/** Parser CSV/TSV (RFC 4180) próprio: aspas, aspas dobradas, quebra dentro de aspas, BOM e `\r\n`. */

export type Delimiter = "," | ";" | "\t";

const CANDIDATE_DELIMITERS: readonly Delimiter[] = [",", ";", "\t"];
const BYTE_ORDER_MARK = "﻿";

type ParserState = { rows: string[][]; row: string[]; field: string; isQuoted: boolean };

function stripBom(text: string): string {
  return text.startsWith(BYTE_ORDER_MARK) ? text.slice(1) : text;
}

/** Conta cada separador fora de aspas na primeira linha; o mais frequente vence (empate: vírgula). */
export function detectDelimiter(text: string): Delimiter {
  const counts = new Map<Delimiter, number>(
    CANDIDATE_DELIMITERS.map((candidate) => [candidate, 0]),
  );
  let isQuoted = false;
  for (const char of stripBom(text)) {
    if (char === '"') isQuoted = !isQuoted;
    if (!isQuoted && (char === "\n" || char === "\r")) break;
    const current = counts.get(char as Delimiter);
    if (!isQuoted && current !== undefined) counts.set(char as Delimiter, current + 1);
  }
  return CANDIDATE_DELIMITERS.reduce(
    (best, candidate) =>
      (counts.get(candidate) ?? 0) > (counts.get(best) ?? 0) ? candidate : best,
    ",",
  );
}

function endRow(state: ParserState): void {
  state.row.push(state.field);
  state.field = "";
  const isBlankLine = state.row.length === 1 && state.row[0] === "";
  if (!isBlankLine) state.rows.push(state.row);
  state.row = [];
}

/** Devolve quantos caracteres extras foram consumidos (aspas dobradas ocupam dois). */
function consumeQuoted(state: ParserState, char: string, next: string): number {
  if (char !== '"') {
    state.field += char;
    return 0;
  }
  if (next === '"') {
    state.field += '"';
    return 1;
  }
  state.isQuoted = false;
  return 0;
}

function consumeUnquoted(
  state: ParserState,
  char: string,
  next: string,
  delimiter: Delimiter,
): number {
  if (char === '"' && state.field === "") state.isQuoted = true;
  else if (char === delimiter) {
    state.row.push(state.field);
    state.field = "";
  } else if (char === "\r" || char === "\n") {
    endRow(state);
    return char === "\r" && next === "\n" ? 1 : 0;
  } else state.field += char;
  return 0;
}

export function parseCsv(text: string, delimiter: Delimiter = detectDelimiter(text)): string[][] {
  const source = stripBom(text);
  const state: ParserState = { rows: [], row: [], field: "", isQuoted: false };
  for (let index = 0; index < source.length; index++) {
    const char = source.charAt(index);
    const next = source.charAt(index + 1);
    index += state.isQuoted
      ? consumeQuoted(state, char, next)
      : consumeUnquoted(state, char, next, delimiter);
  }
  if (state.isQuoted) throw new Error("CSV inválido: aspas não fechadas no fim do arquivo.");
  if (state.field !== "" || state.row.length > 0) endRow(state);
  return state.rows;
}
