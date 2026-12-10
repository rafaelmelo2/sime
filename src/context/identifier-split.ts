/**
 * O tokenizer do FTS5 não separa `parseConfig` nem `load_file` (achado da
 * validação da Fase 1). O índice guarda, ao lado do texto, os pedaços dos
 * identificadores em minúsculas; a consulta passa pelo mesmo corte.
 */

const IDENTIFIER_PATTERN = /[A-Za-z_][A-Za-z0-9_]*/g;
const CAMEL_BOUNDARY = /([a-z0-9])([A-Z])|([A-Z]+)([A-Z][a-z])/g;
const MIN_TERM_LENGTH = 2;
const MAX_QUERY_TERMS = 24;

function splitOneIdentifier(identifier: string): string[] {
  return identifier
    .replace(CAMEL_BOUNDARY, (_match, a, b, c, d) => (a ? `${a} ${b}` : `${c} ${d}`))
    .split(/[_\s]+/)
    .map((part) => part.toLowerCase())
    .filter((part) => part.length >= MIN_TERM_LENGTH);
}

/** Termos extras de um texto: partes de identificadores compostos, sem repetição. */
export function extractIdentifierTerms(text: string): string[] {
  const terms = new Set<string>();
  for (const match of text.matchAll(IDENTIFIER_PATTERN)) {
    const parts = splitOneIdentifier(match[0]);
    if (parts.length < 2) continue;
    for (const part of parts) terms.add(part);
  }
  return [...terms];
}

/** Termos da consulta: palavras inteiras e partes de identificadores, em minúsculas. */
export function extractQueryTerms(query: string): string[] {
  const terms = new Set<string>();
  for (const match of query.matchAll(/[\p{L}\p{N}_]+/gu)) {
    const word = match[0];
    if (word.length >= MIN_TERM_LENGTH) terms.add(word.toLowerCase());
    for (const part of splitOneIdentifier(word)) terms.add(part);
  }
  return [...terms].slice(0, MAX_QUERY_TERMS);
}

/**
 * Consulta FTS5 segura: cada termo vira string entre aspas (sem operadores do
 * usuário), unidas por OR. Vazia quando a consulta não tem termos.
 */
export function buildFtsQuery(query: string): string {
  return extractQueryTerms(query)
    .map((term) => `"${term.replaceAll('"', '""')}"`)
    .join(" OR ");
}
