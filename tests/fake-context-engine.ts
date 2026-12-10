import type { AssembledContext, ContextEngine, IndexStats } from "../src/context/engine-types.ts";

export type FakeEngineOverrides = Partial<{
  assemble: ContextEngine["assemble"];
  stats: IndexStats;
  overview: string;
}>;

const EMPTY_STATS: IndexStats = {
  files: {},
  chunks: 0,
  symbols: 0,
  edges: 0,
  vectors: 0,
  isIndexing: false,
  hasVectorSupport: true,
};

export const SAMPLE_CONTEXT: AssembledContext = {
  text: "src/a.ts:1-3\nconst a = 1;",
  references: [
    { path: "src/a.ts", startLine: 1, endLine: 3, sources: ["fts"], isStale: false, title: "a" },
  ],
  tokens: 12,
  warnings: [],
};

export function createFakeEngine(overrides: FakeEngineOverrides = {}): ContextEngine {
  const chunk = {
    kind: "symbol" as const,
    id: 1,
    path: "src/a.ts",
    fileKind: "code" as const,
    fileHash: "h",
    startLine: 1,
    endLine: 3,
    title: "a",
    text: "const a = 1;",
  };
  return {
    workspaceRoot: "/ws",
    reindex: async () => ({ scanned: 3, updated: 2, removed: 1, failed: [], durationMs: 1500 }),
    search: async () => ({
      hits: [{ chunk, score: 1, sources: ["fts", "vector"], isStale: true }],
      warnings: ["vetores indisponíveis"],
    }),
    findSymbols: () => [
      {
        id: 1,
        path: "src/a.ts",
        name: "a",
        qualifiedName: "a",
        kind: "function",
        startLine: 1,
        endLine: 3,
      },
    ],
    traceCalls: (_name, _direction, depth) => [
      {
        symbol: {
          id: 2,
          path: "src/b.ts",
          name: "b",
          qualifiedName: "b",
          kind: "function",
          startLine: 5,
          endLine: 9,
        },
        depth,
        line: 7,
      },
    ],
    overview: () => overrides.overview ?? "src/ (1 arquivo)",
    assemble: overrides.assemble ?? (async () => SAMPLE_CONTEXT),
    stats: () => overrides.stats ?? { ...EMPTY_STATS, files: { code: 1 }, chunks: 5 },
    close: async () => {},
  };
}
