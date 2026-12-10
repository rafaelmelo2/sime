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
