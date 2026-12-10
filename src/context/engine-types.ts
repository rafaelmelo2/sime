import type { RetrievalSource, SearchHit, StoredSymbol } from "./types.ts";

/** Referência à fonte de um trecho entregue ao modelo (SPEC §7.3). */
export type ContextReference = Readonly<{
  path: string;
  startLine: number;
  endLine: number;
  page?: number;
  title?: string;
  sources: readonly RetrievalSource[];
  isStale: boolean;
}>;

export type AssembledContext = Readonly<{
  /** Bloco pronto para o prompt, com `caminho:linha` em cada trecho. */
  text: string;
  references: readonly ContextReference[];
  tokens: number;
  warnings: readonly string[];
}>;

export type IndexProgress = Readonly<{
  phase: "discovery" | "extraction" | "embedding" | "done";
  processed: number;
  total: number;
}>;

export type IndexReport = Readonly<{
  scanned: number;
  updated: number;
  removed: number;
  failed: readonly Readonly<{ path: string; reason: string }>[];
  durationMs: number;
}>;

export type IndexStats = Readonly<{
  files: Readonly<Record<string, number>>;
  chunks: number;
  symbols: number;
  edges: number;
  vectors: number;
  isIndexing: boolean;
  hasVectorSupport: boolean;
}>;

export type CallDirection = "callers" | "callees";

export type CallTraceEntry = Readonly<{
  symbol: StoredSymbol;
  depth: number;
  /** Linha da chamada no arquivo de origem. */
  line: number;
}>;

export type SearchOutcome = Readonly<{ hits: readonly SearchHit[]; warnings: readonly string[] }>;

/**
 * Fachada do Context Engine usada pelo harness, pelas ferramentas e pela CLI.
 * O núcleo depende só deste contrato; banco, parser e embedder ficam atrás dele.
 */
export type ContextEngine = Readonly<{
  workspaceRoot: string;
  /** Indexação incremental; chamadas concorrentes reaproveitam a mesma execução. */
  reindex: (signal?: AbortSignal) => Promise<IndexReport>;
  search: (query: string, limit: number) => Promise<SearchOutcome>;
  findSymbols: (pattern: string, limit: number) => readonly StoredSymbol[];
  traceCalls: (name: string, direction: CallDirection, depth: number) => readonly CallTraceEntry[];
  /** Mapa hierárquico do projeto (pastas, linguagens, símbolos centrais) dentro do orçamento. */
  overview: (budgetTokens: number) => string;
  /** Contexto recuperado para a mensagem do usuário, dentro do orçamento (SPEC §7.4). */
  assemble: (query: string, budgetTokens: number) => Promise<AssembledContext>;
  stats: () => IndexStats;
  close: () => Promise<void>;
}>;
