export type InlineSegment = Readonly<{ kind: "text" | "bold" | "italic" | "code"; text: string }>;

export type MarkdownBlock =
  | Readonly<{ kind: "heading"; level: number; text: string }>
  | Readonly<{ kind: "code"; language: string; lines: readonly string[] }>
  | Readonly<{ kind: "list"; ordered: boolean; items: readonly string[] }>
  | Readonly<{ kind: "paragraph"; text: string }>;

type ParsedBlock = Readonly<{ block: MarkdownBlock | null; nextIndex: number }>;

const FENCE_PATTERN = /^\s*```(\w*)\s*$/;
const HEADING_PATTERN = /^(#{1,6})\s+(.*)$/;
const LIST_PATTERN = /^\s*(?:[-*]|\d+\.)\s+(.*)$/;
const ORDERED_PATTERN = /^\s*\d+\.\s/;
// Itálico com _ só fora de palavras, para não quebrar nomes como snake_case.
const INLINE_PATTERN = /(\*\*[^*]+\*\*|`[^`]+`|\*[^*\s][^*]*\*|(?<!\w)_[^_\s][^_]*_(?!\w))/;

/** Só trata Markdown como texto: nada de HTML, links ou imagens (saída de modelo não é confiável). */
export function parseMarkdown(source: string): MarkdownBlock[] {
  const lines = source.split("\n");
  const blocks: MarkdownBlock[] = [];
  let index = 0;
  while (index < lines.length) {
    const parsed = parseBlockAt(lines, index);
    if (parsed.block) blocks.push(parsed.block);
    index = parsed.nextIndex;
  }
  return blocks;
}

function parseBlockAt(lines: readonly string[], index: number): ParsedBlock {
  const line = lines[index] ?? "";
  if (line.trim() === "") return { block: null, nextIndex: index + 1 };
  const fence = FENCE_PATTERN.exec(line);
  if (fence) return parseCodeBlock(lines, index, fence[1] ?? "");
  const heading = HEADING_PATTERN.exec(line);
  if (heading) {
    const block = { kind: "heading", level: (heading[1] ?? "#").length, text: heading[2] ?? "" };
    return { block: block as MarkdownBlock, nextIndex: index + 1 };
  }
  if (LIST_PATTERN.test(line)) return parseList(lines, index);
  return parseParagraph(lines, index);
}

function parseCodeBlock(lines: readonly string[], start: number, language: string): ParsedBlock {
  const body: string[] = [];
  let index = start + 1;
  while (index < lines.length && !FENCE_PATTERN.test(lines[index] ?? "")) {
    body.push(lines[index] ?? "");
    index += 1;
  }
  return { block: { kind: "code", language, lines: body }, nextIndex: index + 1 };
}

function parseList(lines: readonly string[], start: number): ParsedBlock {
  const items: string[] = [];
  let index = start;
  for (let match = LIST_PATTERN.exec(lines[index] ?? ""); match; ) {
    items.push(match[1] ?? "");
    index += 1;
    match = LIST_PATTERN.exec(lines[index] ?? "");
  }
  const ordered = ORDERED_PATTERN.test(lines[start] ?? "");
  return { block: { kind: "list", ordered, items }, nextIndex: index };
}

function startsOtherBlock(line: string): boolean {
  return (
    line.trim() === "" ||
    FENCE_PATTERN.test(line) ||
    HEADING_PATTERN.test(line) ||
    LIST_PATTERN.test(line)
  );
}

function parseParagraph(lines: readonly string[], start: number): ParsedBlock {
  const body: string[] = [];
  let index = start;
  while (index < lines.length && !startsOtherBlock(lines[index] ?? "")) {
    body.push(lines[index] ?? "");
    index += 1;
  }
  return {
    block: { kind: "paragraph", text: body.join("\n") },
    nextIndex: Math.max(index, start + 1),
  };
}

export function parseInline(text: string): InlineSegment[] {
  return text
    .split(INLINE_PATTERN)
    .filter((part) => part !== "")
    .map(toSegment);
}

function toSegment(part: string): InlineSegment {
  if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
    return { kind: "bold", text: part.slice(2, -2) };
  }
  const isItalic =
    part.length > 2 &&
    ((part.startsWith("*") && part.endsWith("*")) || (part.startsWith("_") && part.endsWith("_")));
  if (isItalic) return { kind: "italic", text: part.slice(1, -1) };
  if (part.startsWith("`") && part.endsWith("`") && part.length > 2) {
    return { kind: "code", text: part.slice(1, -1) };
  }
  return { kind: "text", text: part };
}
