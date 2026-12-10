import { join } from "node:path";
import type { CodeParser } from "./code-parser.ts";
import { discoverFiles } from "./discovery.ts";
import type { IndexProgress, IndexReport } from "./engine-types.ts";
import { extractFile } from "./extract-file.ts";
import type { FileState, KnowledgeStore } from "./knowledge-store.ts";
import type { DiscoveredFile, Embedder } from "./types.ts";

export const EMBED_PENDING_BATCH_SIZE = 32;

export type IndexWorkspaceInput = Readonly<{
  store: KnowledgeStore;
  parser: CodeParser;
  workspaceRoot: string;
  onProgress?: (progress: IndexProgress) => void;
  signal?: AbortSignal;
}>;

export type EmbedPendingInput = Readonly<{
  store: KnowledgeStore;
  embedder: Embedder;
  signal?: AbortSignal;
  onProgress?: (progress: IndexProgress) => void;
}>;

type FileOutcome = "updated" | "touched" | "unchanged";

async function hashFile(absolutePath: string): Promise<string> {
  const hasher = new Bun.CryptoHasher("sha256");
  hasher.update(await Bun.file(absolutePath).bytes());
  return hasher.digest("hex");
}

/** O filtro por (mtime, tamanho) evita ler o arquivo; o hash decide se é preciso reextrair. */
async function indexOneFile(
  input: IndexWorkspaceInput,
  file: DiscoveredFile,
  previous: FileState | undefined,
): Promise<FileOutcome> {
  if (previous && previous.mtimeMs === file.mtimeMs && previous.sizeBytes === file.sizeBytes) {
    return "unchanged";
  }
  const absolutePath = join(input.workspaceRoot, file.path);
  const hash = await hashFile(absolutePath);
  if (previous?.hash === hash) {
    input.store.touchFile(file.path, file.mtimeMs, file.sizeBytes);
    return "touched";
  }
  const extracted = await extractFile(file, absolutePath, input.parser);
  input.store.replaceFile(file, hash, extracted);
  return "updated";
}

function describeFailure(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Indexação incremental. Falha de um arquivo vai para `failed` e não interrompe os demais. */
export async function indexWorkspace(input: IndexWorkspaceInput): Promise<IndexReport> {
  const startedAt = performance.now();
  const { store, onProgress, signal } = input;
  const files = await discoverFiles(input.workspaceRoot);
  const states = store.getFileStates();
  onProgress?.({ phase: "discovery", processed: files.length, total: files.length });

  const failed: { path: string; reason: string }[] = [];
  let updated = 0;
  for (const [position, file] of files.entries()) {
    signal?.throwIfAborted();
    try {
      if ((await indexOneFile(input, file, states.get(file.path))) === "updated") updated += 1;
    } catch (error) {
      failed.push({ path: file.path, reason: describeFailure(error) });
    }
    onProgress?.({ phase: "extraction", processed: position + 1, total: files.length });
  }

  const present = new Set(files.map((file) => file.path));
  const gone = [...states.keys()].filter((path) => !present.has(path));
  if (gone.length > 0) store.removeFiles(gone);
  return {
    scanned: files.length,
    updated,
    removed: gone.length,
    failed,
    durationMs: Math.round(performance.now() - startedAt),
  };
}

/** Preenche os vetores que faltam, em lotes, até não sobrar nenhum. Devolve quantos gravou. */
export async function embedPendingChunks(input: EmbedPendingInput): Promise<number> {
  const { store, embedder, signal, onProgress } = input;
  const stats = store.getStats();
  const total = Math.max(0, stats.chunks - stats.vectors);
  let embedded = 0;
  while (true) {
    signal?.throwIfAborted();
    const ids = store.chunkIdsMissingVectors(EMBED_PENDING_BATCH_SIZE);
    if (ids.length === 0) return embedded;
    const texts = store.getChunkTexts(ids);
    const ordered = ids.map((id) => texts.get(id) ?? "");
    const vectors = await embedder.embedDocuments(ordered, signal);
    store.saveVectors(
      ids.map((chunkId, index) => ({ chunkId, vector: vectors[index] as Float32Array })),
    );
    embedded += ids.length;
    onProgress?.({ phase: "embedding", processed: embedded, total: Math.max(total, embedded) });
  }
}
