import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import type { SimePaths } from "../config/paths.ts";
import type { SimeConfig } from "../config/schema.ts";
import { createContextEngine } from "../context/context-engine.ts";
import { createIdleEmbeddingRuntime, type EmbeddingRuntime } from "../context/embedding-runtime.ts";
import type { ContextEngine, IndexProgress } from "../context/engine-types.ts";
import { ensureVectorExtension } from "../context/vector-extension.ts";
import { openMemoryStore } from "../memory/memory-store.ts";
import type { MemoryStore } from "../memory/types.ts";

const EMBEDDING_SERVER_LOG = "llama-embedding.log";

export type ContextRuntime = Readonly<{
  engine: ContextEngine;
  memory: MemoryStore;
  /** Aviso de inicialização (ex.: busca vetorial indisponível); vazio quando tudo subiu. */
  warnings: readonly string[];
  stop: () => Promise<void>;
}>;

export type ContextRuntimeRequest = Readonly<{
  paths: SimePaths;
  config: SimeConfig;
  workspace: string;
  watch: "auto" | "off";
  onProgress?: (progress: IndexProgress) => void;
  onWarning?: (message: string) => void;
}>;

async function startEmbeddings(
  request: ContextRuntimeRequest,
  warnings: string[],
): Promise<EmbeddingRuntime | undefined> {
  const embedding = request.config.embedding;
  if (!embedding) {
    warnings.push("Modelo de embedding não configurado: busca só textual. Rode `sime setup`.");
    return undefined;
  }
  try {
    return await createIdleEmbeddingRuntime({
      binaryPath: request.config.runtime.serverBinary,
      modelPath: join(request.paths.models, embedding.file),
      logFile: join(request.paths.logs, EMBEDDING_SERVER_LOG),
      device: embedding.device,
    });
  } catch (error) {
    // A busca textual e o grafo continuam úteis sem vetores: o chat não deve cair por isso.
    warnings.push(`Embeddings indisponíveis (${errorMessage(error)}); busca só textual.`);
    return undefined;
  }
}

async function resolveVectorExtension(
  paths: SimePaths,
  warnings: string[],
): Promise<string | undefined> {
  try {
    return await ensureVectorExtension(paths.runtime);
  } catch (error) {
    warnings.push(`Extensão vetorial indisponível (${errorMessage(error)}); busca só textual.`);
    return undefined;
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Sobe embeddings, índice do workspace e memória; quem chama é dono do `stop()`. */
export async function startContextRuntime(request: ContextRuntimeRequest): Promise<ContextRuntime> {
  const warnings: string[] = [];
  await mkdir(request.paths.knowledge, { recursive: true });
  await mkdir(request.paths.memory, { recursive: true });
  const vectorExtensionPath = await resolveVectorExtension(request.paths, warnings);
  const embeddings = vectorExtensionPath ? await startEmbeddings(request, warnings) : undefined;
  const engine = await createContextEngine({
    workspaceRoot: request.workspace,
    knowledgeDir: request.paths.knowledge,
    watch: request.watch,
    ...(vectorExtensionPath ? { vectorExtensionPath } : {}),
    ...(embeddings ? { embedder: embeddings.embedder } : {}),
    ...(request.onProgress ? { onProgress: request.onProgress } : {}),
    ...(request.onWarning ? { onWarning: request.onWarning } : {}),
  });
  const memory = openMemoryStore(request.paths.memoryDb);
  return {
    engine,
    memory,
    warnings,
    stop: async () => {
      await engine.close();
      memory.close();
      await embeddings?.stop();
    },
  };
}
