import { join } from "node:path";
import type { SimeEvent } from "../events/types.ts";
import type { PromptPrefix } from "../providers/types.ts";
import { ALL_GPU_LAYERS, planGpuLayers, SAFETY_MARGIN_MIB } from "./gpu-layers.ts";
import type { InstanceLease } from "./instance-lease.ts";
import {
  CHAT_KV_CACHE_TYPE,
  defaultCpuThreads,
  type LlamaServer,
  type LlamaServerOptions,
  modelIdFromPath,
  startLlamaServer,
} from "./llama-server.ts";
import { parallelRefusal, requiredMiBWithSlots } from "./parallel-slots.ts";
import type { ProcessIdentity } from "./process-identity.ts";
import { type CacheIdentity, ensureCacheDir } from "./prompt-cache-files.ts";
import { readAvailableRamMiB } from "./ram-probe.ts";
import type { RunningRecord, RunRegistry, ServerSpec } from "./run-registry.ts";
import {
  createSharedServer,
  type LifecycleEvent,
  type SharedServer,
  type StartedServer,
} from "./shared-server.ts";
import { createSlotCache, type SlotCache } from "./slot-cache.ts";
import type { SlotClient } from "./slot-client.ts";
import { createTurnQueue } from "./turn-queue.ts";
import { readFreeVramMiB } from "./vram-probe.ts";

/** Folga sobre o KV estimado: buffers de computação e o crescimento do processo. */
const RAM_KV_MARGIN = 1.2;
const KIB_PER_KILO_TOKEN = 1024;
const CHAT_SERVER_LOG = "llama-server.log";
export const DEFAULT_IDLE_UNLOAD_MS = 30_000;
const CHECK_INTERVAL_MS = 2000;
const LABEL_BY_SLOT = { primary: "normal", strong: "forte", long: "longo" } as const;
const LOAD_REASON_BY_SLOT = {
  primary: "mensagem enviada",
  strong: "modelo forte pedido",
  long: "conversa maior que a janela normal",
} as const;

export type ModelSlot = "primary" | "strong" | "long";

export type SlotModel = Readonly<{
  file: string;
  contextTokens: number;
  /** -1 = automático (o plano decide pela VRAM livre); outro valor é respeitado. */
  gpuLayers: number;
  /** VRAM medida com o modelo inteiro na GPU no contexto configurado. */
  requiredMiB: number;
  totalLayers: number;
  /** false mantém o KV na RAM (`--no-kv-offload`); ausente = KV na GPU. */
  kvOffload?: boolean;
  /** MiB de KV por mil tokens: confere a RAM do modo longo e a memória do paralelismo. */
  kvMiBPerKiloToken?: number;
  /** sha256 do arquivo (catálogo): entra na identidade do cache do prompt (ADR 0009). */
  sha256?: string;
}>;

/** Cache do prompt no disco (ADR 0009); ausente = desligado. */
export type PromptCacheOptions = Readonly<{
  dir: string;
  /** Quem está no slot do servidor compartilhado. */
  stateFile: string;
  /** Build e variante do runtime: o formato do estado salvo muda entre builds. */
  runtimeBuild: string;
  client?: SlotClient;
}>;

export type ModelEvent = Extract<
  SimeEvent,
  { type: "model.loading" | "model.loaded" | "model.unloaded" | "status" | "turn.activity" }
>;

export type AcquiredModel = Readonly<{ baseUrl: string; modelId: string }>;

export type ModelManagerOptions = Readonly<{
  binaryPath: string;
  modelsDir: string;
  logsDir: string;
  models: Readonly<{ primary: SlotModel; strong?: SlotModel; long?: SlotModel }>;
  /** Estado compartilhado entre as telas do sime (ADR 0008). */
  registry: RunRegistry;
  lease: InstanceLease;
  onEvent?: (event: ModelEvent) => void;
  /** 0 desliga o descarregamento por ociosidade. */
  idleUnloadMs?: number;
  /** Pedidos ao mesmo tempo no modo normal; validado pela memória a cada carga. */
  parallelSlots?: number;
  promptCache?: PromptCacheOptions;
  /** Desliga o que disputa a VRAM com o chat (embeddings na GPU) antes de ele subir. */
  makeRoomForChat?: () => Promise<void>;
  /** Injetáveis para teste. */
  startServer?: (options: LlamaServerOptions) => Promise<LlamaServer>;
  readFreeVram?: () => Promise<number | null>;
  readAvailableRam?: () => Promise<number | null>;
  now?: () => number;
  /** Intervalo do relógio de ociosidade e da observação; 0 = só pelo `tick()`. */
  checkIntervalMs?: number;
  switchWaitMs?: number;
  pollMs?: number;
  threads?: number;
}>;

export type ModelManager = Readonly<{
  /** Garante o slot carregado (espera carga em andamento) e devolve o endereço atual. */
  acquire: (slot: ModelSlot, reason?: string) => Promise<AcquiredModel>;
  /** Id que o slot terá quando carregado, sem subir nada. */
  modelIdOf: (slot: ModelSlot) => string;
  contextTokensOf: (slot: ModelSlot) => number;
  hasSlot: (slot: ModelSlot) => boolean;
  /** Motivo pelo qual o slot não sobe agora (hoje: RAM livre curta para o KV longo); null = pode subir. */
  unavailableReason: (slot: ModelSlot) => Promise<string | null>;
  /** Entra na fila justa entre as telas e espera a vez; a função devolvida libera o turno. */
  beginTurn: (signal?: AbortSignal) => Promise<() => void>;
  /** Devolve a vez durante uma espera longa (aprovação); a função devolvida volta ao fim da fila. */
  pauseTurn: () => (signal?: AbortSignal) => Promise<void>;
  /** A pessoa digitou: zera o relógio de ociosidade e sobe o modelo em segundo plano se estiver desligado. */
  notifyActivity: () => void;
  /** Uma volta do relógio: observa mudanças de outras telas e desliga por ociosidade. */
  tick: () => Promise<void>;
  /** Saída desta tela: desliga o servidor se nenhuma outra tela do sime estiver aberta. */
  release: () => Promise<void>;
  /** Conversa ativa desta tela e o prefixo fixo do pedido dela (ADR 0009). */
  setConversation: (id: string, prefix: () => PromptPrefix | null) => void;
  /** Antes de cada pedido, com a vez na fila: restaura a conversa desta tela no slot. */
  prepareSlot: (signal?: AbortSignal) => Promise<void>;
}>;

function toModelEvent(event: LifecycleEvent): ModelEvent {
  if (event.type === "status") return { type: "status", message: event.message };
  if (event.type === "unloaded")
    return { type: "model.unloaded", modelId: event.modelId, reason: event.reason };
  const { spec, reason } = event;
  const base = { modelId: spec.modelId, contextTokens: spec.contextTokens, mode: spec.label };
  return event.type === "loading"
    ? { type: "model.loading", ...base, reason }
    : { type: "model.loaded", ...base, reason };
}

export function createModelManager(options: ModelManagerOptions): ModelManager {
  const startServer = options.startServer ?? startLlamaServer;
  const readFreeVram = options.readFreeVram ?? readFreeVramMiB;
  const readAvailableRam = options.readAvailableRam ?? readAvailableRamMiB;
  const now = options.now ?? Date.now;
  const { registry, lease } = options;
  const parallelSlots = options.parallelSlots ?? 1;
  const emit = (event: ModelEvent) => options.onEvent?.(event);
  let queue: Promise<unknown> = Promise.resolve();
  /** Abortado no `release`: uma carga em andamento desiste em vez de segurar a saída. */
  const lifetime = new AbortController();
  let preloading: Promise<unknown> | undefined;

  function modelFor(slot: ModelSlot): SlotModel {
    const model = options.models[slot];
    if (!model) {
      throw new Error(`Slot "${slot}" não configurado no Model Manager; esperado "primary"`);
    }
    return model;
  }

  function specFor(slot: ModelSlot): ServerSpec {
    const model = modelFor(slot);
    const kvPlace = model.kvOffload === false ? "ram" : "gpu";
    return {
      key: `${model.file}|${model.contextTokens}|${kvPlace}`,
      modelId: modelIdFromPath(model.file),
      contextTokens: model.contextTokens,
      label: LABEL_BY_SLOT[slot],
      slots: 1,
      gpuLayers: model.gpuLayers,
      vramMiB: model.requiredMiB,
    };
  }

  const slotByKey = new Map<string, ModelSlot>();
  for (const slot of ["primary", "strong", "long"] as const)
    if (options.models[slot]) slotByKey.set(specFor(slot).key, slot);

  /**
   * Só com 1 slot (com vários, o servidor escolhe o slot de cada pedido) e fora do modo longo
   * (KV na RAM): uma janela de 256k salva ocuparia vários GB por conversa (ADR 0009).
   */
  function cacheIdentityOf(spec: ServerSpec, runtimeBuild: string): CacheIdentity | null {
    const slot = slotByKey.get(spec.key);
    if (!slot || spec.slots !== 1) return null;
    const model = modelFor(slot);
    if (model.kvOffload === false) return null;
    return {
      modelFile: model.file,
      ...(model.sha256 === undefined ? {} : { modelSha256: model.sha256 }),
      runtimeBuild,
      contextTokens: spec.contextTokens,
      kvType: CHAT_KV_CACHE_TYPE,
      kvOffload: true,
      slots: spec.slots,
      mode: spec.label,
    };
  }

  const promptCache = options.promptCache;
  const slotCache: SlotCache | undefined = promptCache
    ? createSlotCache({
        dir: promptCache.dir,
        stateFile: promptCache.stateFile,
        identityOf: (spec) => cacheIdentityOf(spec, promptCache.runtimeBuild),
        now,
        onActivity: (message) => emit({ type: "turn.activity", phase: "waiting-model", message }),
        ...(promptCache.client ? { client: promptCache.client } : {}),
      })
    : undefined;
  /** Turnos desta tela em andamento (inclui chamadas aninhadas do provedor). */
  let activeTurns = 0;
  let warming: Promise<void> | undefined;

  const turns = createTurnQueue({
    registry,
    // Lê o registro mesmo com `hold`: durante uma troca o número de slots não muda.
    slots: () => {
      const record = shared.record();
      return record?.status === "running" ? record.spec.slots : 1;
    },
    onWait: (position) =>
      emit({
        type: "turn.activity",
        phase: "queued",
        message: `Na fila, ${position - 1} na frente: outra tela do sime está usando o modelo`,
      }),
    ...(options.pollMs === undefined ? {} : { pollMs: options.pollMs }),
  });

  function lastActivityAt(): number {
    const leases = registry.liveLeases().map((entry) => entry.chatActivityAt);
    return Math.max(lease.chatActivityAt(), ...leases);
  }

  /** Paralelismo que cabe agora; recusa com o motivo e cai para 1 (nunca sobe sozinho). */
  async function slotsThatFit(model: SlotModel, freeMiB: number | null): Promise<number> {
    if (parallelSlots <= 1) return 1;
    const refusal = parallelRefusal({
      slots: parallelSlots,
      contextTokens: model.contextTokens,
      requiredMiB: model.requiredMiB,
      kvMiBPerKiloToken: model.kvMiBPerKiloToken ?? 0,
      freeVramMiB: freeMiB,
      availableRamMiB: await readAvailableRam(),
      gpuLayers: model.gpuLayers,
    });
    if (!refusal) return parallelSlots;
    emit({
      type: "status",
      message: `Paralelismo recusado: ${refusal}. Atendendo 1 pedido por vez.`,
    });
    return 1;
  }

  async function measureFreeVram(neededMiB: number): Promise<number | null> {
    const free = await readFreeVram();
    if (free === null || free >= neededMiB + SAFETY_MARGIN_MIB || !options.makeRoomForChat)
      return free;
    // O chat tem prioridade: embeddings na GPU voltam para a CPU antes de ele subir.
    try {
      await options.makeRoomForChat();
    } catch (error) {
      // Último caso: segue com o que couber (menos camadas na GPU) em vez de falhar a carga.
      const reason = error instanceof Error ? error.message : String(error);
      emit({
        type: "status",
        message: `Não consegui tirar os embeddings da GPU (${reason}); o modelo sobe com menos camadas na GPU.`,
      });
    }
    return readFreeVram();
  }

  /** O llama-server exige a pasta existente e termina o caminho com a barra. */
  function slotSaveArgs(): { slotSavePath?: string } {
    if (!promptCache) return {};
    ensureCacheDir(promptCache.dir);
    return { slotSavePath: `${promptCache.dir}/` };
  }

  async function startChat(
    spec: ServerSpec,
    onSpawn: (server: ProcessIdentity) => void,
  ): Promise<StartedServer> {
    const slot = slotByKey.get(spec.key) ?? "primary";
    const model = modelFor(slot);
    const isAuto = model.gpuLayers === ALL_GPU_LAYERS;
    const freeMiB = isAuto || slot === "primary" ? await measureFreeVram(model.requiredMiB) : null;
    const slots = slot === "primary" ? await slotsThatFit(model, freeMiB) : 1;
    const requiredMiB = requiredMiBWithSlots({
      slots,
      contextTokens: model.contextTokens,
      requiredMiB: model.requiredMiB,
      kvMiBPerKiloToken: model.kvMiBPerKiloToken ?? 0,
      freeVramMiB: freeMiB,
      availableRamMiB: null,
      gpuLayers: model.gpuLayers,
    });
    const gpuLayers =
      !isAuto || freeMiB === null
        ? model.gpuLayers
        : planGpuLayers({ requiredMiB, freeMiB, totalLayers: model.totalLayers }).gpuLayers;
    const server = await startServer({
      binaryPath: options.binaryPath,
      modelPath: join(options.modelsDir, model.file),
      contextTokens: model.contextTokens,
      gpuLayers,
      ...(model.kvOffload === undefined ? {} : { kvOffload: model.kvOffload }),
      logFile: join(options.logsDir, CHAT_SERVER_LOG),
      role: "chat",
      parallelSlots: slots,
      threads: options.threads ?? defaultCpuThreads(),
      ...slotSaveArgs(),
      detached: true,
      onSpawn: (pid) => onSpawn(registry.processes.identify(pid)),
      signal: lifetime.signal,
    });
    return {
      server: registry.processes.identify(server.pid),
      baseUrl: server.baseUrl,
      spec: { ...spec, slots, gpuLayers, vramMiB: gpuLayers === 0 ? 0 : requiredMiB },
    };
  }

  const shared: SharedServer = createSharedServer({
    kind: "chat",
    registry,
    now,
    start: startChat,
    isBusy: (includeSelf) => (includeSelf ? turns.anyTicket() : turns.othersActive() > 0),
    lastActivityAt,
    idleMs: options.idleUnloadMs ?? DEFAULT_IDLE_UNLOAD_MS,
    onEvent: (event) => emit(toModelEvent(event)),
    ...(slotCache
      ? { beforeStop: (record: RunningRecord) => slotCache.saveBeforeStop(record) }
      : {}),
    ...(options.switchWaitMs === undefined ? {} : { switchWaitMs: options.switchWaitMs }),
    ...(options.pollMs === undefined ? {} : { pollMs: options.pollMs }),
  });

  async function unavailableReason(slot: ModelSlot): Promise<string | null> {
    const model = modelFor(slot);
    if (model.kvOffload !== false || shared.current()?.spec.key === specFor(slot).key) return null;
    const availableMiB = await readAvailableRam();
    if (availableMiB === null) return null;
    const neededMiB = Math.ceil(
      ((model.kvMiBPerKiloToken ?? 0) * model.contextTokens * RAM_KV_MARGIN) / KIB_PER_KILO_TOKEN,
    );
    if (availableMiB >= neededMiB) return null;
    return `RAM livre insuficiente para a janela longa de ${model.contextTokens} tokens: ${availableMiB} MiB livres, preciso de ${neededMiB} MiB`;
  }

  /** Serializa as operações desta instância; entre instâncias, a trava do registro faz o mesmo. */
  function enqueue<T>(task: () => Promise<T>): Promise<T> {
    const run = queue.then(task, task);
    // O erro volta a quem chamou por `run`; aqui só mantém a fila andando.
    queue = run.catch(() => undefined);
    return run;
  }

  async function acquireNow(slot: ModelSlot, reason: string): Promise<AcquiredModel> {
    const blocked = await unavailableReason(slot);
    if (blocked) throw new Error(blocked);
    const primary = options.models.primary;
    const running = await shared.ensure(specFor(slot), {
      reason,
      // A janela longa do mesmo arquivo serve o normal quando a troca teria de esperar outra tela.
      ...(slot === "primary"
        ? { accept: (spec) => spec.key.startsWith(`${primary.file}|`) && spec.label === "longo" }
        : {}),
      waitMessage: `Outra tela do sime está no meio de um turno; a troca para o modo ${LABEL_BY_SLOT[slot]} espera ela terminar.`,
      // Esperando, devolve o ticket: duas telas querendo modos diferentes não se travam.
      pauseWhileWaiting: () => turns.pause(),
    });
    return { baseUrl: running.baseUrl, modelId: running.spec.modelId };
  }

  function runningRecord(): RunningRecord | null {
    const record = shared.record();
    return record?.status === "running" && !record.hold ? record : null;
  }

  /**
   * Aquece o prefixo da conversa desta tela em segundo plano (ADR 0009), com a vez na fila: só
   * quando ninguém usa o servidor e a conversa vai precisar dele. Um pedido desta tela que chega
   * no meio espera o fim (ele leria o mesmo prefixo de qualquer jeito).
   */
  function scheduleWarm(): void {
    const record = runningRecord();
    if (!slotCache || warming || !record || activeTurns > 0) return;
    if (registry.tickets().length > 0 || !slotCache.shouldWarm(record)) return;
    warming = (async () => {
      const leave = await turns.enter(lifetime.signal);
      try {
        const current = runningRecord();
        if (current?.server.pid === record.server.pid)
          await slotCache.warm(current, lifetime.signal);
      } finally {
        leave();
        lease.touchChat();
      }
    })()
      .catch(() => undefined)
      .finally(() => {
        warming = undefined;
      });
  }

  function notifyActivity(): void {
    lease.touchChat();
    if (shared.current()) {
      scheduleWarm();
      return;
    }
    if (preloading || shared.record()?.status === "loading") return;
    preloading = enqueue(() => acquireNow("primary", "você começou a digitar"))
      .then(scheduleWarm)
      .catch((error: unknown) => {
        const reason = error instanceof Error ? error.message : String(error);
        emit({ type: "status", message: `Não consegui carregar o modelo agora: ${reason}` });
      })
      .finally(() => {
        preloading = undefined;
      });
  }

  async function tick(): Promise<void> {
    lease.flush();
    shared.observe();
    await shared.stopIfIdle();
  }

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
  // Ao abrir, já observa e adota um servidor deixado por tela que morreu.
  if (timer) void tick().catch(() => undefined);

  return {
    acquire: async (slot, reason) => {
      modelFor(slot);
      return enqueue(() => acquireNow(slot, reason ?? LOAD_REASON_BY_SLOT[slot]));
    },
    modelIdOf: (slot) => modelIdFromPath(modelFor(slot).file),
    contextTokensOf: (slot) => modelFor(slot).contextTokens,
    hasSlot: (slot) => options.models[slot] !== undefined,
    unavailableReason: (slot) => enqueue(() => unavailableReason(slot)),
    beginTurn: async (signal) => {
      activeTurns++;
      let leave: () => void;
      try {
        leave = await turns.enter(signal);
      } catch (error) {
        activeTurns--;
        throw error;
      }
      let left = false;
      return () => {
        if (left) return;
        left = true;
        activeTurns--;
        leave();
        lease.touchChat();
      };
    },
    setConversation: (id, prefix) => slotCache?.setConversation(id, prefix),
    prepareSlot: async (signal) => {
      const record = runningRecord();
      if (slotCache && record) await slotCache.prepare(record, signal);
    },
    notifyActivity,
    tick,
    pauseTurn: () => turns.pause(),
    release: async () => {
      clearInterval(timer);
      lifetime.abort();
      // Sem esperar a fila desta tela: uma carga em andamento desiste pelo `lifetime` e solta a
      // trava, que serializa esta saída com ela.
      await shared.releaseIfLast("a última tela do sime foi fechada");
    },
  };
}
