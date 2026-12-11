import { graphemes } from "./layout/rows.ts";

/** Texto da entrada e a posição do cursor (offset de string, sempre em fronteira de caractere). */
export type InputBuffer = Readonly<{ text: string; cursor: number }>;

export const EMPTY_INPUT: InputBuffer = { text: "", cursor: 0 };

// biome-ignore lint/suspicious/noControlCharactersInRegex: a entrada nunca guarda controle, só \n
const CONTROL_PATTERN = /[\x00-\x09\x0b-\x1f\x7f]/g;

/** Tira caracteres de controle (menos a quebra de linha) e normaliza \r\n e \r para \n. */
export function cleanTyped(text: string): string {
  return text.replace(/\r\n?/g, "\n").replace(CONTROL_PATTERN, "");
}

/** Texto que vale enviar: sem controle e com algo além de espaço. */
export function submittable(text: string): string | null {
  const clean = cleanTyped(text).trim();
  return clean === "" ? null : clean;
}

export function insertText(buffer: InputBuffer, typed: string): InputBuffer {
  const piece = cleanTyped(typed);
  if (piece === "") return buffer;
  const { text, cursor } = buffer;
  return {
    text: text.slice(0, cursor) + piece + text.slice(cursor),
    cursor: cursor + piece.length,
  };
}

function previousBoundary(text: string, cursor: number): number {
  let offset = 0;
  for (const piece of graphemes(text.slice(0, cursor))) {
    if (offset + piece.length >= cursor) return offset;
    offset += piece.length;
  }
  return offset;
}

function nextBoundary(text: string, cursor: number): number {
  const [next] = graphemes(text.slice(cursor));
  return cursor + (next?.length ?? 0);
}

export function deleteBackward(buffer: InputBuffer): InputBuffer {
  if (buffer.cursor === 0) return buffer;
  const start = previousBoundary(buffer.text, buffer.cursor);
  return { text: buffer.text.slice(0, start) + buffer.text.slice(buffer.cursor), cursor: start };
}

export function deleteForward(buffer: InputBuffer): InputBuffer {
  const end = nextBoundary(buffer.text, buffer.cursor);
  return {
    text: buffer.text.slice(0, buffer.cursor) + buffer.text.slice(end),
    cursor: buffer.cursor,
  };
}

export function moveLeft(buffer: InputBuffer): InputBuffer {
  return { ...buffer, cursor: previousBoundary(buffer.text, buffer.cursor) };
}

export function moveRight(buffer: InputBuffer): InputBuffer {
  return { ...buffer, cursor: nextBoundary(buffer.text, buffer.cursor) };
}

/** Início da linha onde está o cursor (o texto colado pode ter várias). */
export function lineStart(buffer: InputBuffer): InputBuffer {
  return { ...buffer, cursor: buffer.text.lastIndexOf("\n", buffer.cursor - 1) + 1 };
}

export function lineEnd(buffer: InputBuffer): InputBuffer {
  const next = buffer.text.indexOf("\n", buffer.cursor);
  return { ...buffer, cursor: next < 0 ? buffer.text.length : next };
}

export function fromText(text: string): InputBuffer {
  return { text, cursor: text.length };
}

/** Ctrl+U: apaga do cursor até o início da linha, como no shell. */
export function deleteToLineStart(buffer: InputBuffer): InputBuffer {
  const start = buffer.text.lastIndexOf("\n", buffer.cursor - 1) + 1;
  return { text: buffer.text.slice(0, start) + buffer.text.slice(buffer.cursor), cursor: start };
}
