import type { ParsedSymbol } from "./code-symbols.ts";
import { chunkByLines, isBlank, MAX_CHUNK_CHARS } from "./text-chunker.ts";
import type { ChunkDraft } from "./types.ts";

/** Classe maior que isto vira um chunk por método mais o cabeçalho. */
export const MAX_SYMBOL_CHUNK_LINES = 120;

type LineRange = Readonly<{ startLine: number; endLine: number }>;

function sliceLines(lines: readonly string[], range: LineRange): string {
  return lines.slice(range.startLine - 1, range.endLine).join("\n");
}

/** Linhas consecutivas dentro de `outer` que `isIncluded` aceita. */
function collectRuns(outer: LineRange, isIncluded: (line: number) => boolean): LineRange[] {
  const runs: LineRange[] = [];
  let start: number | undefined;
  for (let line = outer.startLine; line <= outer.endLine + 1; line++) {
    const included = line <= outer.endLine && isIncluded(line);
    if (included && start === undefined) start = line;
    if (!included && start !== undefined) {
      runs.push({ startLine: start, endLine: line - 1 });
      start = undefined;
    }
  }
  return runs;
}

function symbolChunks(lines: readonly string[], range: LineRange, title: string): ChunkDraft[] {
  const text = sliceLines(lines, range);
  if (isBlank(text)) return [];
  if (text.length <= MAX_CHUNK_CHARS)
    return [{ kind: "symbol", startLine: range.startLine, endLine: range.endLine, title, text }];
  // Símbolo gigante não cabe num chunk: cai em janelas, ainda com o título do símbolo.
  return chunkByLines(text, range.startLine).map((chunk) => ({ ...chunk, kind: "symbol", title }));
}

function splitLargeSymbol(
  lines: readonly string[],
  symbol: ParsedSymbol,
  children: readonly ParsedSymbol[],
): ChunkDraft[] {
  const isInChild = (line: number) =>
    children.some((child) => child.startLine <= line && line <= child.endLine);
  const headerRuns = collectRuns(symbol, (line) => !isInChild(line));
  return [
    ...headerRuns.flatMap((run) => symbolChunks(lines, run, symbol.qualifiedName)),
    ...children.flatMap((child) => symbolChunks(lines, child, child.qualifiedName)),
  ].sort((a, b) => a.startLine - b.startLine);
}

function chunksForTopLevel(
  lines: readonly string[],
  symbols: readonly ParsedSymbol[],
  index: number,
): ChunkDraft[] {
  const symbol = symbols[index];
  if (!symbol) return [];
  const children = symbols.filter((candidate) => candidate.parentIndex === index);
  const isLarge = symbol.endLine - symbol.startLine + 1 > MAX_SYMBOL_CHUNK_LINES;
  if (isLarge && children.length > 0) return splitLargeSymbol(lines, symbol, children);
  return symbolChunks(lines, symbol, symbol.qualifiedName);
}

/** Um chunk por símbolo de topo; o que sobra entre eles (imports, código solto) vira janelas. */
export function buildCodeChunks(source: string, symbols: readonly ParsedSymbol[]): ChunkDraft[] {
  const lines = source.split(/\r?\n/);
  if (lines.length > 1 && lines[lines.length - 1] === "") lines.pop();
  const topLevel = symbols.flatMap((symbol, index) => (symbol.parentIndex === -1 ? [index] : []));
  const symbolChunkList = topLevel.flatMap((index) => chunksForTopLevel(lines, symbols, index));
  const isCovered = (line: number) =>
    topLevel.some((index) => {
      const symbol = symbols[index];
      return symbol !== undefined && symbol.startLine <= line && line <= symbol.endLine;
    });
  const gapChunks = collectRuns(
    { startLine: 1, endLine: lines.length },
    (line) => !isCovered(line),
  ).flatMap((run) => chunkByLines(sliceLines(lines, run), run.startLine));
  return [...symbolChunkList, ...gapChunks].sort(
    (a, b) => a.startLine - b.startLine || a.endLine - b.endLine,
  );
}
