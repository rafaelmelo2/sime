import type { EmbeddingDevice } from "../config/schema.ts";
import { SAFETY_MARGIN_MIB } from "../models/gpu-layers.ts";
import type { InstanceLease } from "../models/instance-lease.ts";
import {
  cpuEmbeddingThreads,
  defaultCpuThreads,
  type LlamaServer,
  type LlamaServerOptions,
  modelIdFromPath,
  startLlamaServer,
} from "../models/llama-server.ts";
import type { RunRegistry, ServerSpec } from "../models/run-registry.ts";
import {
  createSharedServer,
  LAST_SCREEN_REASON,
  type RunningServer,
} from "../models/shared-server.ts";
import { readFreeVramMiB } from "../models/vram-probe.ts";
import { createLlamaEmbedder, EMBED_BATCH_SIZE } from "./embedder.ts";
import type { Embedder } from "./types.ts";

export const DEFAULT_EMBEDDING_DIMENSIONS = 1024;
/**
 * O chunker corta em 4000 caracteres: o maior trecho real medido tem 1469 tokens e 4000
 * caracteres hexadecimais dão 3515. Acima da janela o servidor recusa o trecho (ADR 0008).
 */
const EMBEDDING_CONTEXT_TOKENS = 4096;
/** Sem uso por este tempo (somando todas as telas), o servidor de embedding é desligado. */
export const EMBEDDING_IDLE_MS = 10 * 60_000;
/** De quanto em quanto tempo um servidor na CPU confere se já cabe de volta na GPU. */
const PROMOTION_CHECK_MS = 30_000;
const CHECK_INTERVAL_MS = 5000;
/** Quanto um lote espera o chat terminar de subir antes de usar a GPU mesmo assim. */
const YIELD_TO_CHAT_MS = 60_000;
const YIELD_POLL_MS = 100;
/** Quanto o chat espera o lote em andamento antes de subir com menos camadas na GPU. */
const EVICT_WAIT_MS = 30_000;
/** De quanto em quanto tempo a indexação pausada confere se o turno do chat acabou. */
const CHAT_TURN_POLL_MS = 500;
const PAUSED_FOR_CHAT_MESSAGE = "Indexação pausada enquanto o modelo de chat trabalha.";

export type EmbeddingPlacement = "gpu" | "cpu";

export type PlacementInput = Readonly<{
  device: EmbeddingDevice;
  /** null = sem NVIDIA ou leitura falhou. */
  freeVramMiB: number | null;
  /** VRAM medida do servidor de embedding com todas as camadas na GPU. */
  requiredMiB: number;
  /** O chat está subindo: a VRAM livre agora ainda não mostra o que ele vai ocupar. */
  chatLoading: boolean;
}>;

/**
 * GPU sempre que a config pede e a VRAM livre na hora comporta o servidor inteiro com a folga
 * (ADR 0008); senão CPU. `cpu` na config (GPU de 4 GB ou menos) nunca usa a GPU.
 */
export function chooseEmbeddingPlacement(input: PlacementInput): EmbeddingPlacement {
  if (input.device === "cpu" || input.chatLoading || input.freeVramMiB === null) return "cpu";
  return input.freeVramMiB >= input.requiredMiB + SAFETY_MARGIN_MIB ? "gpu" : "cpu";
}

export type EmbeddingRuntimeOptions = Readonly<{
  binaryPath: string;
  modelPath: string;
  logFile: string;
  device: EmbeddingDevice;
  /** VRAM do servidor com todas as camadas na GPU (catálogo). */
  requiredMiB: number;
  registry: RunRegistry;
  lease: InstanceLease;
  threads?: number;
  dimensions?: number;
  idleMs?: number;
  onStatus?: (message: string) => void;
  /** Injetáveis para teste. */
  startServer?: (options: LlamaServerOptions) => Promise<LlamaServer>;
  readFreeVram?: () => Promise<number | null>;
  now?: () => number;
  checkIntervalMs?: number;
  chatTurnPollMs?: number;
}>;

export type EmbeddingRuntime = Readonly<{
  embedder: Embedder;
  /** Saída desta tela: desliga o servidor se nenhuma outra tela do sime estiver aberta. */
  stop: () => Promise<void>;
  /** Saída desta tela sem desligar nada: o servidor fica para quem solta os servidores depois. */
  detach: () => void;
  tick: () => Promise<void>;
}>;

function embeddingBusy(registry: RunRegistry, includeSelf: boolean): boolean {
  const self = registry.processes.self.pid;
  return registry
    .liveLeases()
    .some((lease) => lease.embeddingBusy && (includeSelf || lease.pid !== self));
}

function specFor(
  modelPath: string,
  placement: EmbeddingPlacement,
  requiredMiB: number,
): ServerSpec {
  return {
    key: `${modelPath}|${placement}`,
    modelId: modelIdFromPath(modelPath),
    contextTokens: EMBEDDING_CONTEXT_TOKENS,
    label: placement,
    slots: 1,
    gpuLayers: placement === "gpu" ? -1 : 0,
    vramMiB: placement === "gpu" ? requiredMiB : 0,
  };
}

/**
 * Servidor de embedding compartilhado entre as telas (ADR 0008). Sobe na primeira chamada,
 * cada lote de 16 trechos garante o servidor e relê o endereço, então trocar GPU por CPU
 * entre lotes não perde trabalho; um lote que falha na troca é repetido uma vez.
 */
export function createSharedEmbeddingRuntime(options: EmbeddingRuntimeOptions): EmbeddingRuntime {
  const { registry, lease } = options;
  const now = options.now ?? Date.now;
  const startServer = options.startServer ?? startLlamaServer;
  const readFreeVram = options.readFreeVram ?? readFreeVramMiB;
  const dimensions = options.dimensions ?? DEFAULT_EMBEDDING_DIMENSIONS;
  let localHolds = 0;
  let lastPlacementCheck = Number.NEGATIVE_INFINITY;

  const shared = createSharedServer({
    kind: "embedding",
    registry,
    now,
    isBusy: (includeSelf) => embeddingBusy(registry, includeSelf),
    lastActivityAt: () =>
      Math.max(0, ...registry.liveLeases().map((entry) => entry.embeddingActivityAt)),
    idleMs: options.idleMs ?? EMBEDDING_IDLE_MS,
    start: async (spec, onSpawn) => {
      const onCpu = spec.label === "cpu";
      const server = await startServer({
        binaryPath: options.binaryPath,
        modelPath: options.modelPath,
        logFile: options.logFile,
        contextTokens: EMBEDDING_CONTEXT_TOKENS,
        gpuLayers: spec.gpuLayers,
        role: "embedding",
        // Na CPU, 1/4 dos núcleos: a indexação nunca pesa a máquina inteira.
        threads: options.threads ?? (onCpu ? cpuEmbeddingThreads() : defaultCpuThreads()),
        detached: true,
        onSpawn: (pid) => onSpawn(registry.processes.identify(pid)),
        // Na CPU a GPU fica escondida: 0 MiB de VRAM para o chat.
        ...(onCpu ? { cudaVisibleDevices: "" } : {}),
      });
      return { server: registry.processes.identify(server.pid), baseUrl: server.baseUrl };
    },
  });

  async function desiredPlacement(): Promise<EmbeddingPlacement> {
    const running = shared.current();
    if (options.device === "cpu") return "cpu";
    if (running?.spec.label === "gpu") return "gpu";
    // Na CPU (ou parado): mede de novo só de tempos em tempos e com um lote só desta tela.
    if (running && (localHolds > 1 || now() - lastPlacementCheck < PROMOTION_CHECK_MS))
      return "cpu";
    lastPlacementCheck = now();
    return chooseEmbeddingPlacement({
      device: options.device,
      freeVramMiB: await readFreeVram(),
      requiredMiB: options.requiredMiB,
      chatLoading: registry.readServer("chat")?.status === "loading",
    });
  }

  async function ensureServer(): Promise<RunningServer> {
    const placement = await desiredPlacement();
    return shared.ensure(specFor(options.modelPath, placement, options.requiredMiB), {
      reason: placement === "gpu" ? "embeddings na GPU" : "embeddings na CPU",
      // Outra tela no meio de um lote: usa o servidor que está lá em vez de esperar.
      accept: () => true,
      waitMessage: "Aguardando outra tela do sime terminar um lote de embeddings.",
    });
  }

  /**
   * O chat está subindo e o embedding ocupa a GPU: o lote espera sem marcar uso, para o
   * chat conseguir tirar o embedding da GPU entre um lote e outro.
   */
  async function yieldToChat(signal?: AbortSignal): Promise<void> {
    const deadline = Date.now() + YIELD_TO_CHAT_MS;
    while (Date.now() < deadline && !signal?.aborted) {
      const chatLoading = registry.readServer("chat")?.status === "loading";
      if (!chatLoading || shared.current()?.spec.label !== "gpu") return;
      await Bun.sleep(YIELD_POLL_MS);
    }
  }

  async function withServer<T>(use: (embedder: Embedder) => Promise<T>, signal?: AbortSignal) {
    await yieldToChat(signal);
    const release = lease.holdEmbedding();
    localHolds++;
    try {
      for (let attempt = 0; ; attempt++) {
        const running = await ensureServer();
        try {
          return await use(createLlamaEmbedder({ baseUrl: running.baseUrl, dimensions }));
        } catch (error) {
          // O servidor pode ter sido trocado entre a leitura e o pedido: repete uma vez.
          if (attempt >= 1 || signal?.aborted) throw error;
        }
      }
    } finally {
      localHolds--;
      release();
    }
  }

  const chatTurnRunning = () => registry.liveLeases().some((entry) => entry.chatTurnBusy);
  const chatTurnPollMs = options.chatTurnPollMs ?? CHAT_TURN_POLL_MS;

  /** Turno do chat em andamento em qualquer tela (desde a busca de contexto): espera ele acabar. */
  async function pauseForChatTurns(signal?: AbortSignal): Promise<void> {
    let announced = false;
    while (!signal?.aborted && chatTurnRunning()) {
      if (!announced) options.onStatus?.(PAUSED_FOR_CHAT_MESSAGE);
      announced = true;
      await Bun.sleep(chatTurnPollMs);
    }
  }

  /**
   * Um lote de indexação que cede ao chat: se um turno começa no meio, o pedido é cancelado (o
   * servidor larga os trechos que faltam) e o mesmo lote é refeito depois do turno. Sem isso, a
   * consulta do turno esperava o lote inteiro na fila do servidor (~1 min na CPU).
   */
  async function embedBatchYielding(
    batch: readonly string[],
    signal?: AbortSignal,
  ): Promise<Float32Array[]> {
    for (;;) {
      await pauseForChatTurns(signal);
      const yielded = new AbortController();
      const batchSignal = signal ? AbortSignal.any([signal, yielded.signal]) : yielded.signal;
      const watch = setInterval(() => {
        if (chatTurnRunning()) yielded.abort();
      }, chatTurnPollMs);
      try {
        return await withServer((inner) => inner.embedDocuments(batch, batchSignal), batchSignal);
      } catch (error) {
        if (signal?.aborted || !yielded.signal.aborted) throw error;
      } finally {
        clearInterval(watch);
      }
    }
  }

  const embedder: Embedder = {
    dimensions,
    embedDocuments: async (texts, signal) => {
      const vectors: Float32Array[] = [];
      for (let start = 0; start < texts.length; start += EMBED_BATCH_SIZE) {
        const batch = texts.slice(start, start + EMBED_BATCH_SIZE);
        vectors.push(...(await embedBatchYielding(batch, signal)));
      }
      return vectors;
    },
    embedQuery: (text, signal) => withServer((inner) => inner.embedQuery(text, signal), signal),
  };

  const tick = async () => {
    lease.flush();
    await shared.stopIfIdle();
  };
  const checkIntervalMs = options.checkIntervalMs ?? CHECK_INTERVAL_MS;
  const timer =
    checkIntervalMs > 0
      ? setInterval(() => {
          tick().catch(() => {
            // Falha passageira de leitura do registro: a próxima volta tenta de novo.
          });
        }, checkIntervalMs)
      : undefined;
  timer?.unref();

  return {
    embedder,
    tick,
    stop: async () => {
      clearInterval(timer);
      await shared.releaseIfLast(LAST_SCREEN_REASON);
    },
    detach: () => clearInterval(timer),
  };
}

/**
 * Prioridade do chat (ADR 0008): desliga o servidor de embedding que está na GPU, esperando o
 * lote em andamento de qualquer tela; o próximo lote sobe na CPU porque o chat está carregando.
 */
export function createEmbeddingGpuEvictor(
  registry: RunRegistry,
  onStatus?: (message: string) => void,
): () => Promise<void> {
  const shared = createSharedServer({
    kind: "embedding",
    registry,
    now: Date.now,
    isBusy: (includeSelf) => embeddingBusy(registry, includeSelf),
    lastActivityAt: () => 0,
    idleMs: 0,
    start: () => Promise.reject(new Error("O liberador de VRAM nunca sobe servidor")),
  });
  return async () => {
    const record = registry.readServer("embedding");
    if (record?.status !== "running" || record.spec.label !== "gpu") return;
    await shared.evict(
      (spec) => spec.label === "gpu",
      "o modelo de chat precisa da VRAM",
      EVICT_WAIT_MS,
    );
    onStatus?.("Embeddings passaram para a CPU: o modelo de chat precisa da VRAM.");
  };
}
