import type { CallDirection, CallTraceEntry } from "./engine-types.ts";
import type { KnowledgeStore } from "./knowledge-store.ts";
import type { StoredSymbol } from "./types.ts";

export const MAX_TRACE_DEPTH = 3;
const RELATIONS_PER_SYMBOL = 50;
const SYMBOLS_PER_NAME = 20;

function definitionsNamed(store: KnowledgeStore, name: string): StoredSymbol[] {
  return store
    .findSymbols(name, SYMBOLS_PER_NAME)
    .filter((symbol) => symbol.name.toLowerCase() === name.toLowerCase());
}

/** Chamadores no nível do arquivo não têm símbolo e ficam de fora: a entrada precisa de um StoredSymbol. */
function expandCallers(store: KnowledgeStore, symbol: StoredSymbol, depth: number) {
  const entries: CallTraceEntry[] = [];
  for (const caller of store.findCallers(symbol.name, RELATIONS_PER_SYMBOL)) {
    if (caller.fromQualifiedName === undefined) continue;
    const found = store.getSymbol(caller.path, caller.fromQualifiedName);
    if (found) entries.push({ symbol: found, depth, line: caller.line });
  }
  return entries;
}

function expandCallees(store: KnowledgeStore, symbol: StoredSymbol, depth: number) {
  const entries: CallTraceEntry[] = [];
  for (const callee of store.findCallees(symbol.path, symbol.qualifiedName)) {
    const target = definitionsNamed(store, callee.targetName)[0];
    if (target) entries.push({ symbol: target, depth, line: callee.line });
  }
  return entries;
}

/** BFS por camadas até `depth` (no máximo 3), sem repetir símbolo. */
export function traceCalls(
  store: KnowledgeStore,
  name: string,
  direction: CallDirection,
  depth: number,
): CallTraceEntry[] {
  const maxDepth = Math.min(Math.max(1, Math.floor(depth)), MAX_TRACE_DEPTH);
  const expand = direction === "callers" ? expandCallers : expandCallees;
  const seen = new Set<number>();
  const result: CallTraceEntry[] = [];
  let frontier = definitionsNamed(store, name);
  for (const start of frontier) seen.add(start.id);
  for (let level = 1; level <= maxDepth && frontier.length > 0; level += 1) {
    const next: StoredSymbol[] = [];
    for (const symbol of frontier) {
      for (const entry of expand(store, symbol, level)) {
        if (seen.has(entry.symbol.id)) continue;
        seen.add(entry.symbol.id);
        result.push(entry);
        next.push(entry.symbol);
      }
    }
    frontier = next;
  }
  return result;
}
