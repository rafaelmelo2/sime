import type { EmbeddingDevice } from "../config/schema.ts";
import { startLlamaServer } from "../models/llama-server.ts";
import { createLlamaEmbedder } from "./embedder.ts";
import type { Embedder } from "./types.ts";

export const DEFAULT_EMBEDDING_DIMENSIONS = 1024;
/** Cabe os trechos mais longos do chunker com folga; o lote físico do servidor é 2048. */
const EMBEDDING_CONTEXT_TOKENS = 8192;

export type EmbeddingRuntimeOptions = Readonly<{
  binaryPath: string;
  modelPath: string;
  logFile: string;
  threads?: number;
  device: EmbeddingDevice;
  dimensions?: number;
}>;

export type EmbeddingRuntime = Readonly<{ embedder: Embedder; stop: () => Promise<void> }>;

/**
 * Sobe o llama-server só de embeddings na CPU (gpuLayers 0): a VRAM fica toda
 * para o modelo de chat no alvo de 4 GB. Foi medido cerca de 7 trechos/s.
 */
export async function startEmbeddingRuntime(
  options: EmbeddingRuntimeOptions,
): Promise<EmbeddingRuntime> {
  const server = await startLlamaServer({
    binaryPath: options.binaryPath,
    modelPath: options.modelPath,
    logFile: options.logFile,
    contextTokens: EMBEDDING_CONTEXT_TOKENS,
    gpuLayers: 0,
    role: "embedding",
    ...(options.threads === undefined ? {} : { threads: options.threads }),
    ...(options.device === "cpu" ? { cudaVisibleDevices: "" } : {}),
  });
  const embedder = createLlamaEmbedder({
    baseUrl: server.baseUrl,
    dimensions: options.dimensions ?? DEFAULT_EMBEDDING_DIMENSIONS,
  });
  return { embedder, stop: server.stop };
}

/** Sem uso por este tempo, o servidor de embedding é desligado para liberar RAM e VRAM. */
export const EMBEDDING_IDLE_MS = 10 * 60_000;

export type IdleEmbedderOptions = Readonly<{
  start: () => Promise<EmbeddingRuntime>;
  dimensions: number;
  idleMs?: number;
}>;

/**
 * Embedder que sobe o servidor na primeira chamada e o desliga após `idleMs` sem uso.
 * Chamadas simultâneas compartilham a mesma subida; o `stop()` final vale em qualquer estado.
 */
export function createIdleEmbedder(options: IdleEmbedderOptions): EmbeddingRuntime {
  const idleMs = options.idleMs ?? EMBEDDING_IDLE_MS;
  let running: Promise<EmbeddingRuntime> | undefined;
  let pending = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;

  function shutdown(): Promise<void> {
    clearTimeout(timer);
    timer = undefined;
    const previous = running;
    running = undefined;
    return previous ? previous.then((runtime) => runtime.stop()) : Promise.resolve();
  }

  function armTimer(): void {
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (pending === 0) void shutdown();
    }, idleMs);
    timer.unref();
  }

  async function withRuntime<T>(use: (embedder: Embedder) => Promise<T>): Promise<T> {
    clearTimeout(timer);
    pending++;
    try {
      running ??= options.start().catch((error: unknown) => {
        running = undefined; // falha na subida não fica em cache: a próxima chamada tenta de novo
        throw error;
      });
      return await use((await running).embedder);
    } finally {
      pending--;
      if (running) armTimer();
    }
  }

  const embedder: Embedder = {
    dimensions: options.dimensions,
    embedDocuments: (texts, signal) => withRuntime((inner) => inner.embedDocuments(texts, signal)),
    embedQuery: (text, signal) => withRuntime((inner) => inner.embedQuery(text, signal)),
  };
  return { embedder, stop: shutdown };
}

/** Versão sob demanda de `startEmbeddingRuntime`: nada sobe até o primeiro uso. */
export function createIdleEmbeddingRuntime(options: EmbeddingRuntimeOptions): EmbeddingRuntime {
  return createIdleEmbedder({
    start: () => startEmbeddingRuntime(options),
    dimensions: options.dimensions ?? DEFAULT_EMBEDDING_DIMENSIONS,
  });
}
