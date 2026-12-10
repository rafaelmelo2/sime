export type SearchResult = Readonly<{ title: string; url: string; snippet: string }>;

/** Porta de busca na web: hoje só o SearXNG implementa; trocar de motor não toca nas ferramentas. */
export type SearchProvider = Readonly<{
  search: (query: string, limit: number, signal: AbortSignal) => Promise<readonly SearchResult[]>;
}>;
