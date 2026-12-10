import type { ChunkDraft } from "./types.ts";

export const WINDOW_LINES = 60;
export const WINDOW_OVERLAP_LINES = 8;
/** Teto por chunk: mantém o trecho dentro do que o embedder e o orçamento de contexto aguentam. */
export const MAX_CHUNK_CHARS = 4000;

const HALF = 2;

export type TextPiece = Readonly<{ offset: number; text: string }>;

export function splitLines(text: string): string[] {
  const lines = text.split(/\r?\n/);
  if (lines.length > 1 && lines[lines.length - 1] === "") lines.pop();
  return lines;
}

export function isBlank(text: string): boolean {
  return text.trim() === "";
}

function findCutPoint(window: string): number {
  const newline = window.lastIndexOf("\n");
  if (newline > window.length / HALF) return newline + 1;
  const space = window.lastIndexOf(" ");
  if (space > window.length / HALF) return space + 1;
  return window.length;
}

/** Corta por tamanho, preferindo quebra de linha e depois espaço, para não partir palavras. */
export function splitByChars(text: string, maxChars = MAX_CHUNK_CHARS): TextPiece[] {
  const pieces: TextPiece[] = [];
  let position = 0;
  while (position < text.length) {
    const window = text.slice(position, position + maxChars);
    const isLast = position + window.length >= text.length;
    const length = isLast ? window.length : findCutPoint(window);
    const piece = text.slice(position, position + length);
    if (!isBlank(piece)) pieces.push({ offset: position, text: piece });
    position += length;
  }
  return pieces;
}

function countWindowLines(lines: readonly string[], start: number): number {
  const limit = Math.min(WINDOW_LINES, lines.length - start);
  let chars = 0;
  let count = 0;
  while (count < limit) {
    chars += (lines[start + count] ?? "").length + 1;
    if (chars > MAX_CHUNK_CHARS && count > 0) break;
    count++;
  }
  return count;
}

function windowChunks(text: string, startLine: number, endLine: number): ChunkDraft[] {
  if (isBlank(text)) return [];
  if (text.length <= MAX_CHUNK_CHARS) return [{ kind: "window", startLine, endLine, text }];
  // Só acontece com uma linha gigante (arquivo minificado): corta por caracteres.
  return splitByChars(text).map((piece) => ({
    kind: "window",
    startLine,
    endLine,
    text: piece.text,
  }));
}

/** Janelas de linhas com sobreposição; linhas começam em `firstLine` (1-based, inclusivas). */
export function chunkByLines(text: string, firstLine = 1): ChunkDraft[] {
  const lines = splitLines(text);
  const chunks: ChunkDraft[] = [];
  let start = 0;
  while (start < lines.length) {
    const count = countWindowLines(lines, start);
    const windowText = lines.slice(start, start + count).join("\n");
    chunks.push(...windowChunks(windowText, firstLine + start, firstLine + start + count - 1));
    if (start + count >= lines.length) break;
    start += Math.max(count - WINDOW_OVERLAP_LINES, 1);
  }
  return chunks;
}
