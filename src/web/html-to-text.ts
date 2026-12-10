/** Converte HTML em texto simples (Markdown leve) sem pacote: bom o bastante para um modelo ler. */

export type PageText = Readonly<{ title: string; text: string }>;

const DROPPED_ELEMENTS = /<(script|style|noscript|svg|nav|footer|head)\b[\s\S]*?<\/\1\s*>/gi;
const COMMENTS = /<!--[\s\S]*?-->/g;
const TITLE = /<title\b[^>]*>([\s\S]*?)<\/title\s*>/i;
const HEADING = /<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1\s*>/gi;
const ANCHOR = /<a\b[^>]*?\shref\s*=\s*(?:"([^"]*)"|'([^']*)')[^>]*>([\s\S]*?)<\/a\s*>/gi;
const LIST_ITEM = /<li\b[^>]*>/gi;
const BLOCK_BREAKS =
  /<\/?(?:p|div|br|tr|ul|ol|section|article|header|table|blockquote|pre)\b[^>]*>/gi;
const ANY_TAG = /<[^>]+>/g;
const ENTITY = /&(#x[0-9a-f]+|#\d+|[a-z]+);/gi;
const MAX_CODE_POINT = 0x10_ffff;

const NAMED_ENTITIES: Readonly<Record<string, string>> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  copy: "©",
  reg: "®",
  hellip: "…",
  mdash: String.fromCharCode(0x2014),
  ndash: String.fromCharCode(0x2013),
  laquo: "«",
  raquo: "»",
  ccedil: "ç",
  atilde: "ã",
  otilde: "õ",
  aacute: "á",
  eacute: "é",
  iacute: "í",
  oacute: "ó",
  uacute: "ú",
  acirc: "â",
  ecirc: "ê",
  ocirc: "ô",
};

function decodeEntity(match: string, body: string): string {
  if (!body.startsWith("#")) return NAMED_ENTITIES[body.toLowerCase()] ?? match;
  const isHex = body[1]?.toLowerCase() === "x";
  const code = Number.parseInt(body.slice(isHex ? 2 : 1), isHex ? 16 : 10);
  return code > 0 && code <= MAX_CODE_POINT ? String.fromCodePoint(code) : match;
}

export function decodeEntities(text: string): string {
  return text.replace(ENTITY, decodeEntity);
}

function stripTags(html: string): string {
  return html.replace(ANY_TAG, "");
}

function renderAnchor(_match: string, doubleQuoted?: string, singleQuoted?: string, inner = "") {
  const label = stripTags(inner).trim();
  const url = decodeEntities((doubleQuoted ?? singleQuoted ?? "").trim());
  return /^https?:\/\//i.test(url) && label ? `${label} (${url})` : label;
}

function renderHeading(_match: string, level: string, inner: string): string {
  return `\n\n${"#".repeat(Number(level))} ${stripTags(inner).trim()}\n\n`;
}

function collapseWhitespace(text: string): string {
  return text
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => line.replace(/[ \t ]+/g, " ").trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function extractTitle(html: string): string {
  const raw = TITLE.exec(html)?.[1] ?? "";
  return collapseWhitespace(decodeEntities(stripTags(raw))).replace(/\n/g, " ");
}

export function htmlToText(html: string): PageText {
  const title = extractTitle(html);
  const body = html
    .replace(COMMENTS, "")
    .replace(DROPPED_ELEMENTS, "")
    .replace(HEADING, renderHeading)
    .replace(ANCHOR, renderAnchor)
    .replace(LIST_ITEM, "\n- ")
    .replace(BLOCK_BREAKS, "\n");
  return { title, text: collapseWhitespace(decodeEntities(stripTags(body))) };
}
