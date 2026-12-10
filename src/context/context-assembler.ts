import type { AssembledContext, ContextReference, SearchOutcome } from "./engine-types.ts";
import { languageForPath } from "./languages.ts";
import { estimateTokens, type SearchHit } from "./types.ts";

export const MIN_USEFUL_CHARACTERS = 3;
export const SEARCH_HIT_LIMIT = 20;
/** Abaixo disso um bloco cortado quase não traz informação, então é melhor omitir. */
export const MIN_TRUNCATED_BLOCK_TOKENS = 100;
export const STALE_NOTICE = "(arquivo mudou desde a indexação; releia antes de editar)";
const TRUNCATION_NOTICE = "[trecho cortado pelo orçamento de contexto]";

const GREETINGS: ReadonlySet<string> = new Set([
  "oi",
  "ola",
  "olá",
  "ok",
  "obrigado",
  "obrigada",
  "valeu",
  "tchau",
  "bom dia",
  "boa tarde",
  "boa noite",
  "hi",
  "hello",
  "thanks",
]);

const EMPTY_CONTEXT: AssembledContext = { text: "", references: [], tokens: 0, warnings: [] };

export type AssembleInput = Readonly<{
  query: string;
  budgetTokens: number;
  search: (query: string, limit: number) => Promise<SearchOutcome>;
}>;

function isTrivialQuery(query: string): boolean {
  const normalized = query
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, "")
    .replace(/\s+/g, " ")
    .trim();
  return normalized.length < MIN_USEFUL_CHARACTERS || GREETINGS.has(normalized);
}

function overlaps(a: SearchHit, b: SearchHit): boolean {
  return (
    a.chunk.path === b.chunk.path &&
    a.chunk.page === b.chunk.page &&
    a.chunk.startLine <= b.chunk.endLine &&
    b.chunk.startLine <= a.chunk.endLine
  );
}

/** A lista vem em ordem de relevância: quem chega depois e se sobrepõe a um já aceito é descartado. */
function dropOverlaps(hits: readonly SearchHit[]): SearchHit[] {
  const kept: SearchHit[] = [];
  for (const hit of hits) {
    if (!kept.some((other) => overlaps(hit, other))) kept.push(hit);
  }
  return kept;
}

function fenceLanguage(hit: SearchHit): string {
  const { fileKind, path } = hit.chunk;
  if (fileKind === "markdown") return "markdown";
  if (fileKind === "pdf" || fileKind === "docx") return "text";
  return languageForPath(path)?.id ?? "";
}

/** Cerca mais longa que qualquer sequência de crases do trecho, para o bloco não fechar antes da hora. */
function fenceFor(text: string): string {
  const longestRun = Math.max(0, ...(text.match(/`+/g) ?? []).map((run) => run.length));
  return "`".repeat(Math.max(3, longestRun + 1));
}

function formatHeader(hit: SearchHit): string {
  const { chunk } = hit;
  const place =
    chunk.page === undefined
      ? `${chunk.path}:${chunk.startLine}-${chunk.endLine}`
      : `${chunk.path} página ${chunk.page}`;
  const title = chunk.title ? ` (${chunk.title})` : "";
  return `### ${place}${title} [${hit.sources.join("+")}]`;
}

function formatBlock(hit: SearchHit, text: string): string {
  const fence = fenceFor(text);
  const stale = hit.isStale ? `${STALE_NOTICE}\n` : "";
  return `${formatHeader(hit)}\n${stale}${fence}${fenceLanguage(hit)}\n${text}\n${fence}`;
}

function toReference(hit: SearchHit): ContextReference {
  const { chunk } = hit;
  return {
    path: chunk.path,
    startLine: chunk.startLine,
    endLine: chunk.endLine,
    sources: hit.sources,
    isStale: hit.isStale,
    ...(chunk.page === undefined ? {} : { page: chunk.page }),
    ...(chunk.title === undefined ? {} : { title: chunk.title }),
  };
}

/** Corta por linhas inteiras até o bloco caber em `maxTokens`; undefined se nem o mínimo cabe. */
function truncateBlock(hit: SearchHit, maxTokens: number): string | undefined {
  if (maxTokens < MIN_TRUNCATED_BLOCK_TOKENS) return undefined;
  const lines = hit.chunk.text.split("\n");
  while (lines.length > 1) {
    lines.pop();
    const block = formatBlock(hit, `${lines.join("\n")}\n${TRUNCATION_NOTICE}`);
    if (estimateTokens(block) <= maxTokens) return block;
  }
  return undefined;
}

type Packed = { blocks: string[]; references: ContextReference[]; warnings: string[] };

function packWithinBudget(hits: readonly SearchHit[], budgetTokens: number): Packed {
  const packed: Packed = { blocks: [], references: [], warnings: [] };
  let used = 0;
  for (const [position, hit] of hits.entries()) {
    const full = formatBlock(hit, hit.chunk.text);
    const cost = estimateTokens(`${full}\n\n`);
    const fits = used + cost <= budgetTokens;
    const block = fits ? full : truncateBlock(hit, budgetTokens - used);
    if (block) {
      packed.blocks.push(block);
      packed.references.push(toReference(hit));
      used += estimateTokens(`${block}\n\n`);
      if (hit.isStale) packed.warnings.push(`${hit.chunk.path} mudou desde a indexação.`);
    }
    if (!fits) {
      const omitted = hits.length - position - (block ? 1 : 0);
      packed.warnings.push(
        `Orçamento de contexto esgotado: ${omitted} trecho(s) omitido(s)${block ? " e 1 cortado" : ""}.`,
      );
      break;
    }
  }
  return packed;
}

export async function assembleContext(input: AssembleInput): Promise<AssembledContext> {
  if (input.budgetTokens <= 0 || isTrivialQuery(input.query)) return EMPTY_CONTEXT;
  const outcome = await input.search(input.query, SEARCH_HIT_LIMIT);
  const hits = dropOverlaps(outcome.hits);
  const packed = packWithinBudget(hits, input.budgetTokens);
  const text = packed.blocks.join("\n\n");
  return {
    text,
    references: packed.references,
    tokens: estimateTokens(text),
    warnings: [...outcome.warnings, ...packed.warnings],
  };
}
