import { statSync } from "node:fs";
import { join } from "node:path";
import { extractQueryTerms } from "./identifier-split.ts";
import type { KnowledgeStore } from "./knowledge-store.ts";
import type { Embedder, RetrievalSource, SearchHit, StoredChunk } from "./types.ts";

export const RRF_K = 60;
const CANDIDATE_LIMIT = 50;
const GRAPH_SYMBOLS_PER_TERM = 5;
const GRAPH_RELATIONS_PER_SYMBOL = 10;
const SOURCE_WEIGHTS: Readonly<Record<RetrievalSource, number>> = {
  fts: 1,
  vector: 1,
  graph: 0.5,
};

export type RankedList = Readonly<{ source: RetrievalSource; ids: readonly number[] }>;
export type FusedEntry = Readonly<{
  chunkId: number;
  score: number;
  sources: readonly RetrievalSource[];
}>;

/** Fusão por posição: listas com escalas diferentes (bm25, distância) se somam sem normalizar. */
export function reciprocalRankFusion(lists: readonly RankedList[]): FusedEntry[] {
  const scores = new Map<number, { score: number; sources: RetrievalSource[] }>();
  for (const list of lists) {
    list.ids.forEach((chunkId, position) => {
      const entry = scores.get(chunkId) ?? { score: 0, sources: [] };
      entry.score += SOURCE_WEIGHTS[list.source] / (RRF_K + position + 1);
      if (!entry.sources.includes(list.source)) entry.sources.push(list.source);
      scores.set(chunkId, entry);
    });
  }
  return [...scores.entries()]
    .map(([chunkId, entry]) => ({ chunkId, ...entry }))
    .sort((a, b) => b.score - a.score || a.chunkId - b.chunkId);
}

export type HybridSearchInput = Readonly<{
  store: KnowledgeStore;
  embedder?: Embedder;
  workspaceRoot: string;
  query: string;
  limit: number;
}>;

export type HybridSearchResult = Readonly<{ hits: SearchHit[]; warnings: string[] }>;

async function searchVectorList(input: HybridSearchInput, warnings: string[]): Promise<number[]> {
  const { store, embedder, query } = input;
  if (!embedder || !store.hasVectorSupport()) return [];
  try {
    const vector = await embedder.embedQuery(query);
    return store.searchVectors(vector, CANDIDATE_LIMIT).map((match) => match.chunkId);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    warnings.push(`Busca semântica indisponível, usando só texto e grafo: ${reason}`);
    return [];
  }
}

function queryIdentifiers(query: string): string[] {
  const raw = query.match(/[A-Za-z_][A-Za-z0-9_]*/g) ?? [];
  return [...new Set([...extractQueryTerms(query), ...raw])];
}

function addChunk(ids: number[], chunkId: number | undefined): void {
  if (chunkId !== undefined && !ids.includes(chunkId)) ids.push(chunkId);
}

/** Símbolos citados na consulta e seus vizinhos de chamada a 1 salto. */
function searchGraphList(store: KnowledgeStore, query: string): number[] {
  const ids: number[] = [];
  for (const term of queryIdentifiers(query)) {
    const exact = store
      .findSymbols(term, GRAPH_SYMBOLS_PER_TERM)
      .filter((symbol) => symbol.name.toLowerCase() === term.toLowerCase());
    for (const symbol of exact) addGraphNeighbours(store, symbol, ids);
  }
  return ids;
}

function addGraphNeighbours(
  store: KnowledgeStore,
  symbol: { name: string; path: string; qualifiedName: string; startLine: number },
  ids: number[],
): void {
  addChunk(ids, store.getSymbolChunkId({ ...symbol, line: symbol.startLine }));
  for (const caller of store.findCallers(symbol.name, GRAPH_RELATIONS_PER_SYMBOL)) {
    addChunk(ids, store.getSymbolChunkId({ ...callerLocation(caller) }));
  }
  const callees = store.findCallees(symbol.path, symbol.qualifiedName);
  for (const callee of callees.slice(0, GRAPH_RELATIONS_PER_SYMBOL)) {
    const target = store.findSymbols(callee.targetName, 1)[0];
    if (target) addChunk(ids, store.getSymbolChunkId({ ...target, line: target.startLine }));
  }
}

function callerLocation(caller: { path: string; line: number; fromQualifiedName?: string }) {
  return {
    path: caller.path,
    line: caller.line,
    ...(caller.fromQualifiedName === undefined ? {} : { qualifiedName: caller.fromQualifiedName }),
  };
}

/** Arquivo apagado ou alterado depois da indexação: o trecho pode não existir mais (SPEC §7.4). */
function isChunkStale(
  chunk: StoredChunk,
  workspaceRoot: string,
  states: ReadonlyMap<string, { mtimeMs: number; sizeBytes: number }>,
): boolean {
  const indexed = states.get(chunk.path);
  if (!indexed) return true;
  try {
    const current = statSync(join(workspaceRoot, chunk.path));
    return current.mtimeMs !== indexed.mtimeMs || current.size !== indexed.sizeBytes;
  } catch {
    return true;
  }
}

export async function hybridSearch(input: HybridSearchInput): Promise<HybridSearchResult> {
  const { store, query, limit, workspaceRoot } = input;
  const warnings: string[] = [];
  const lists: RankedList[] = [
    { source: "fts", ids: store.searchFts(query, CANDIDATE_LIMIT).map((m) => m.chunkId) },
    { source: "vector", ids: await searchVectorList(input, warnings) },
    { source: "graph", ids: searchGraphList(store, query) },
  ];
  const fused = reciprocalRankFusion(lists).slice(0, limit);
  const chunks = new Map(store.getChunks(fused.map((e) => e.chunkId)).map((c) => [c.id, c]));
  const states = store.getFileStates();
  const hits = fused.flatMap((entry) => {
    const chunk = chunks.get(entry.chunkId);
    if (!chunk) return [];
    const isStale = isChunkStale(chunk, workspaceRoot, states);
    return [{ chunk, score: entry.score, sources: entry.sources, isStale }];
  });
  return { hits, warnings };
}
