import {
  type InlineSegment,
  type MarkdownBlock,
  parseInline,
  parseMarkdown,
} from "../markdown-parse.ts";
import { ACCENT_TEXT_COLOR, CODE_COLOR, MUTED_COLOR } from "../theme.ts";
import {
  decorativeRow,
  EMPTY_ROW,
  type Row,
  type Run,
  type Style,
  textWidth,
  wrapRuns,
} from "./rows.ts";

const BOLD: Style = { bold: true };
const ITALIC: Style = { italic: true };
const CODE: Style = { color: CODE_COLOR };
const HEADING: Style = { bold: true, color: ACCENT_TEXT_COLOR };
const HEADING_MAIN: Style = { bold: true, underline: true, color: ACCENT_TEXT_COLOR };
const MARKER: Style = { color: ACCENT_TEXT_COLOR };
const GUTTER: Style = { color: MUTED_COLOR };
const LANGUAGE: Style = { color: MUTED_COLOR, bold: true };
const CODE_GUTTER = "│ ";

function segmentRun(segment: InlineSegment): Run {
  if (segment.kind === "bold") return { text: segment.text, style: BOLD };
  if (segment.kind === "italic") return { text: segment.text, style: ITALIC };
  if (segment.kind === "code") return { text: segment.text, style: CODE };
  return { text: segment.text };
}

export function inlineRuns(text: string): Run[] {
  return parseInline(text).map(segmentRun);
}

/** Quebra `runs` com `firstPrefix` na primeira linha e `restPrefix` nas seguintes. */
export function wrapWithPrefix(
  runs: readonly Run[],
  width: number,
  firstPrefix: readonly Run[],
  restPrefix: readonly Run[] = firstPrefix,
): Row[] {
  const prefixWidth = textWidth(firstPrefix.map((run) => run.text).join(""));
  return wrapRuns(runs, width - prefixWidth).map((line, index) => ({
    prefix: index === 0 ? firstPrefix : restPrefix,
    content: line.runs,
    continues: line.continues,
  }));
}

function listRows(
  block: Extract<MarkdownBlock, { kind: "list" }>,
  width: number,
  indent: Run,
): Row[] {
  return block.items.flatMap((item, index) => {
    // O marcador fica no conteúdo: quem copia uma lista quer os marcadores junto.
    const marker = block.ordered ? `${index + 1}. ` : "• ";
    const hang: Run = { text: `${indent.text}${" ".repeat(textWidth(marker))}` };
    return wrapWithPrefix(inlineRuns(item), width, [hang]).map((row, line) =>
      line === 0
        ? { ...row, prefix: [indent], content: [{ text: marker, style: MARKER }, ...row.content] }
        : row,
    );
  });
}

function codeRows(
  block: Extract<MarkdownBlock, { kind: "code" }>,
  width: number,
  indent: Run,
): Row[] {
  const gutter: Run[] = [indent, { text: CODE_GUTTER, style: GUTTER }];
  const label =
    block.language === ""
      ? []
      : [decorativeRow([...gutter, { text: block.language, style: LANGUAGE }])];
  const body = (block.lines.length === 0 ? [""] : block.lines).flatMap((line) =>
    wrapWithPrefix([{ text: line, style: CODE }], width, gutter),
  );
  return [...label, ...body];
}

function blockRows(block: MarkdownBlock, width: number, indent: Run): Row[] {
  if (block.kind === "heading") {
    return wrapWithPrefix(
      [{ text: block.text, style: block.level === 1 ? HEADING_MAIN : HEADING }],
      width,
      [indent],
    );
  }
  if (block.kind === "code") return codeRows(block, width, indent);
  if (block.kind === "list") return listRows(block, width, indent);
  return wrapWithPrefix(inlineRuns(block.text), width, [indent]);
}

/** Markdown em linhas da tela, com uma linha em branco entre blocos. Só texto, nada de HTML. */
export function markdownRows(source: string, width: number, indentColumns: number): Row[] {
  const indent: Run = { text: " ".repeat(indentColumns) };
  return parseMarkdown(source).flatMap((block, index) => [
    ...(index > 0 ? [EMPTY_ROW] : []),
    ...blockRows(block, width, indent),
  ]);
}
