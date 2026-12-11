import { mkdirSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { traceCalls } from "./call-trace.ts";
import { createCodeParser } from "./code-parser.ts";
import { assembleContext } from "./context-assembler.ts";
import type {
  ContextEngine,
  IndexProgress,
  IndexReport,
  IndexStats,
  SearchOutcome,
} from "./engine-types.ts";
import { embedPendingChunks, indexWorkspace } from "./indexer.ts";
import { type KnowledgeStore, openKnowledgeStore } from "./knowledge-store.ts";
import { buildProjectOverview } from "./project-overview.ts";
import { hybridSearch } from "./retrieval.ts";
import type { Embedder } from "./types.ts";
import { watchWorkspace } from "./watcher.ts";

export const DEFAULT_DIMENSIONS = 1024;
const DATABASE_NAME_LENGTH = 16;
const WORKSPACE_ROOT_META_KEY = "workspace_root";
/**
 * Quanto o fechamento espera a indexação cancelada parar. Ela para no próximo ponto de
 * conferência (o pedido de embedding em andamento é abortado); o teto só evita que um passo
 * sem cancelamento (subida do servidor de embedding) segure a saída.
 */
const CLOSE_WAIT_MS = 2000;

export type ContextEngineOptions = Readonly<{
  workspaceRoot: string;
  /** Pasta dos bancos; cada workspace tem o seu arquivo. */
  knowledgeDir: string;
  vectorExtensionPath?: string;
  embedder?: Embedder;
  dimensions?: number;
  onProgress?: (progress: IndexProgress) => void;
  /** Falhas que não derrubam o índice (ex.: embedder fora do ar, reindexação em segundo plano). */
  onWarning?: (message: string) => void;
  watch: "auto" | "off";
}>;

export function databaseNameFor(realRoot: string): string {
  const hash = new Bun.CryptoHasher("sha256").update(realRoot).digest("hex");
  return `${hash.slice(0, DATABASE_NAME_LENGTH)}.db`;
}

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function openStore(options: ContextEngineOptions, realRoot: string): KnowledgeStore {
  mkdirSync(options.knowledgeDir, { recursive: true });
  const store = openKnowledgeStore({
    dbPath: join(options.knowledgeDir, databaseNameFor(realRoot)),
    dimensions: options.dimensions ?? DEFAULT_DIMENSIONS,
    ...(options.vectorExtensionPath ? { vectorExtensionPath: options.vectorExtensionPath } : {}),
  });
  store.setMeta(WORKSPACE_ROOT_META_KEY, realRoot);
  return store;
}

function readStats(store: KnowledgeStore, isIndexing: boolean): IndexStats {
  const stats = store.getStats();
  return {
    files: stats.filesByKind,
    chunks: stats.chunks,
    symbols: stats.symbols,
    edges: stats.edges,
    vectors: stats.vectors,
    isIndexing,
    hasVectorSupport: store.hasVectorSupport(),
  };
}

export async function createContextEngine(options: ContextEngineOptions): Promise<ContextEngine> {
  const realRoot = realpathSync(options.workspaceRoot);
  const store = openStore(options, realRoot);
  const parser = createCodeParser();
  const closing = new AbortController();
  const { embedder, onProgress, onWarning } = options;
  let running: Promise<IndexReport> | undefined;

  const embedAfterExtraction = async (signal: AbortSignal): Promise<void> => {
    if (!embedder) return;
    try {
      await embedPendingChunks({ store, embedder, signal, ...(onProgress ? { onProgress } : {}) });
    } catch (error) {
      if (signal.aborted) throw error;
      onWarning?.(
        `Embeddings pendentes: ${describeError(error)}. O índice segue só com texto e grafo.`,
      );
    }
  };

  const runIndexing = async (callerSignal: AbortSignal | undefined): Promise<IndexReport> => {
    const signal = callerSignal ? AbortSignal.any([closing.signal, callerSignal]) : closing.signal;
    const report = await indexWorkspace({
      store,
      parser,
      workspaceRoot: realRoot,
      signal,
      ...(onProgress ? { onProgress } : {}),
    });
    await embedAfterExtraction(signal);
    const total = store.getStats().chunks;
    onProgress?.({ phase: "done", processed: total, total });
    return report;
  };

  const reindex = (signal?: AbortSignal): Promise<IndexReport> => {
    running ??= runIndexing(signal).finally(() => {
      running = undefined;
    });
    return running;
  };

  const reindexInBackground = (): void => {
    reindex().catch((error) => {
      if (!closing.signal.aborted) onWarning?.(`Reindexação falhou: ${describeError(error)}`);
    });
  };

  const watcher =
    options.watch === "auto"
      ? watchWorkspace({ root: realRoot, onChange: reindexInBackground })
      : undefined;

  const search = (query: string, limit: number): Promise<SearchOutcome> =>
    hybridSearch({
      store,
      workspaceRoot: realRoot,
      query,
      limit,
      ...(embedder ? { embedder } : {}),
    });

  return {
    workspaceRoot: realRoot,
    reindex,
    search,
    findSymbols: (pattern, limit) => store.findSymbols(pattern, limit),
    traceCalls: (name, direction, depth) => traceCalls(store, name, direction, depth),
    overview: (budgetTokens) =>
      buildProjectOverview({ store, workspaceRoot: realRoot, budgetTokens }),
    assemble: (query, budgetTokens) => assembleContext({ query, budgetTokens, search }),
    stats: () => readStats(store, running !== undefined),
    async close() {
      watcher?.stop();
      closing.abort();
      if (running) await Promise.race([running.catch(() => undefined), Bun.sleep(CLOSE_WAIT_MS)]);
      store.close();
    },
  };
}
