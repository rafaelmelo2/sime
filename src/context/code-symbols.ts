import type { Node, Query } from "@vscode/tree-sitter-wasm";
import type { EdgeDraft, EdgeKind, SymbolDraft, SymbolKind } from "./types.ts";

/** Símbolo com posição em bytes, para decidir quem contém quem sem depender de linhas. */
export type ParsedSymbol = SymbolDraft &
  Readonly<{ startIndex: number; endIndex: number; parentIndex: number }>;

type Candidate = Readonly<{
  kind: SymbolKind;
  name: string;
  owner?: string;
  startIndex: number;
  endIndex: number;
  startLine: number;
  endLine: number;
}>;

const SYMBOL_KINDS: ReadonlySet<string> = new Set([
  "function",
  "method",
  "class",
  "interface",
  "type",
  "enum",
  "module",
]);
const CONTAINER_KINDS: ReadonlySet<SymbolKind> = new Set(["class", "interface", "enum", "module"]);
const METHOD_OWNER_KINDS: ReadonlySet<SymbolKind> = new Set(["class", "interface", "enum"]);
/** Nós que embrulham a definição e carregam `export` ou decoradores: entram no trecho. */
const WRAPPER_TYPES: ReadonlySet<string> = new Set(["export_statement", "decorated_definition"]);
const QUOTE_PATTERN = /^["'`]|["'`]$/g;

function expandToWrapper(node: Node): Node {
  const parent = node.parent;
  return parent && WRAPPER_TYPES.has(parent.type) ? parent : node;
}

function lastLine(node: Node): number {
  const { row, column } = node.endPosition;
  return column === 0 && row > node.startPosition.row ? row : row + 1;
}

function toCandidate(captures: readonly { name: string; node: Node }[]): Candidate | undefined {
  const definition = captures.find((capture) => SYMBOL_KINDS.has(capture.name));
  const name = captures.find((capture) => capture.name === "name");
  if (!definition || !name) return undefined;
  const node = expandToWrapper(definition.node);
  return {
    kind: definition.name as SymbolKind,
    name: name.node.text,
    owner: captures.find((capture) => capture.name === "owner")?.node.text,
    startIndex: node.startIndex,
    endIndex: node.endIndex,
    startLine: node.startPosition.row + 1,
    endLine: lastLine(node),
  };
}

/** Dois padrões podem casar o mesmo nó (função solta e método de impl): vence o que tem dono. */
function dedupeCandidates(candidates: readonly Candidate[]): Candidate[] {
  const byRange = new Map<string, Candidate>();
  for (const candidate of candidates) {
    const key = `${candidate.startIndex}:${candidate.endIndex}`;
    const existing = byRange.get(key);
    if (!existing || (!existing.owner && candidate.owner)) byRange.set(key, candidate);
  }
  return [...byRange.values()].sort(
    (a, b) => a.startIndex - b.startIndex || b.endIndex - a.endIndex,
  );
}

function contains(outer: { startIndex: number; endIndex: number }, inner: Candidate): boolean {
  return outer.startIndex <= inner.startIndex && inner.endIndex <= outer.endIndex;
}

export function collectSymbols(query: Query, root: Node): ParsedSymbol[] {
  const candidates = query
    .matches(root)
    .map((match) => toCandidate(match.captures))
    .filter((candidate): candidate is Candidate => candidate !== undefined);
  const symbols: ParsedSymbol[] = [];
  const stack: number[] = [];
  for (const candidate of dedupeCandidates(candidates)) {
    while (
      stack.length > 0 &&
      !contains(symbols[stack[stack.length - 1] ?? 0] ?? candidate, candidate)
    ) {
      stack.pop();
    }
    const parentIndex = stack[stack.length - 1] ?? -1;
    symbols.push(qualify(candidate, symbols[parentIndex], parentIndex));
    stack.push(symbols.length - 1);
  }
  return symbols;
}

function qualify(
  candidate: Candidate,
  parent: ParsedSymbol | undefined,
  parentIndex: number,
): ParsedSymbol {
  const container = parent && CONTAINER_KINDS.has(parent.kind) ? parent : undefined;
  const ownerName = candidate.owner ?? container?.qualifiedName;
  const isMethod =
    candidate.kind === "function" &&
    (candidate.owner !== undefined || (container && METHOD_OWNER_KINDS.has(container.kind)));
  return {
    name: candidate.name,
    qualifiedName: ownerName ? `${ownerName}.${candidate.name}` : candidate.name,
    kind: isMethod ? "method" : candidate.kind,
    startLine: candidate.startLine,
    endLine: candidate.endLine,
    startIndex: candidate.startIndex,
    endIndex: candidate.endIndex,
    parentIndex,
  };
}

function innermostSymbol(
  symbols: readonly ParsedSymbol[],
  index: number,
): ParsedSymbol | undefined {
  // Ordenados por início e fim decrescente: o último que contém o ponto é o mais interno.
  return symbols.findLast((symbol) => symbol.startIndex <= index && index < symbol.endIndex);
}

/** `captureName` é `callee` (chamadas) ou `module` (imports); veja language-queries.ts. */
export function collectEdges(
  query: Query,
  root: Node,
  symbols: readonly ParsedSymbol[],
  kind: EdgeKind,
): EdgeDraft[] {
  const captureName = kind === "calls" ? "callee" : "module";
  return query
    .captures(root)
    .filter((capture) => capture.name === captureName)
    .map((capture) => ({
      kind,
      fromQualifiedName: innermostSymbol(symbols, capture.node.startIndex)?.qualifiedName,
      targetName: capture.node.text.replace(QUOTE_PATTERN, ""),
      line: capture.node.startPosition.row + 1,
    }));
}
