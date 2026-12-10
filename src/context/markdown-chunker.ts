import { chunkByLines, isBlank, MAX_CHUNK_CHARS, splitLines } from "./text-chunker.ts";
import type { ChunkDraft, ExtractedFile } from "./types.ts";

const HEADING_PATTERN = /^ {0,3}(#{1,6})[ \t]+(.*?)(?:[ \t]+#+)?[ \t]*$/;
const FENCE_PATTERN = /^ {0,3}(`{3,}|~{3,})/;
const TITLE_SEPARATOR = " > ";

type Section = { title?: string; startLine: number; endLine: number };
type Paragraph = Readonly<{ startLine: number; endLine: number }>;

function nextFence(line: string, openFence: string | undefined): string | undefined {
  const marker = FENCE_PATTERN.exec(line)?.[1];
  if (!marker) return openFence;
  if (!openFence) return marker;
  const closes = marker[0] === openFence[0] && marker.length >= openFence.length;
  return closes ? undefined : openFence;
}

/** Cabeçalho `#` dentro de bloco de código cercado não abre seção. */
function findSections(lines: readonly string[]): Section[] {
  const sections: Section[] = [{ startLine: 1, endLine: lines.length }];
  const path: { level: number; text: string }[] = [];
  let openFence: string | undefined;
  lines.forEach((line, index) => {
    const wasInsideFence = openFence !== undefined;
    openFence = nextFence(line, openFence);
    const heading = wasInsideFence || openFence ? null : HEADING_PATTERN.exec(line);
    if (!heading?.[2]) return;
    const level = (heading[1] ?? "#").length;
    while (path.length > 0 && (path[path.length - 1]?.level ?? 0) >= level) path.pop();
    path.push({ level, text: heading[2] });
    const previous = sections[sections.length - 1];
    if (previous) previous.endLine = index;
    sections.push({
      title: path.map((entry) => entry.text).join(TITLE_SEPARATOR),
      startLine: index + 1,
      endLine: lines.length,
    });
  });
  return sections;
}

function findParagraphs(lines: readonly string[], section: Section): Paragraph[] {
  const paragraphs: Paragraph[] = [];
  let start: number | undefined;
  for (let line = section.startLine; line <= section.endLine + 1; line++) {
    const isBlankLine = line > section.endLine || isBlank(lines[line - 1] ?? "");
    if (!isBlankLine && start === undefined) start = line;
    if (isBlankLine && start !== undefined) {
      paragraphs.push({ startLine: start, endLine: line - 1 });
      start = undefined;
    }
  }
  return paragraphs;
}

function sliceLines(lines: readonly string[], startLine: number, endLine: number): string {
  return lines.slice(startLine - 1, endLine).join("\n");
}

function oversizedChunks(text: string, startLine: number, title?: string): ChunkDraft[] {
  return chunkByLines(text, startLine).map((chunk) => ({ ...chunk, kind: "section", title }));
}

function chunkSection(lines: readonly string[], section: Section): ChunkDraft[] {
  const { title } = section;
  const whole = sliceLines(lines, section.startLine, section.endLine);
  if (isBlank(whole)) return [];
  if (whole.length <= MAX_CHUNK_CHARS) {
    return [
      {
        kind: "section",
        startLine: section.startLine,
        endLine: section.endLine,
        title,
        text: whole,
      },
    ];
  }
  return packParagraphs(lines, findParagraphs(lines, section), title);
}

function packParagraphs(
  lines: readonly string[],
  paragraphs: readonly Paragraph[],
  title?: string,
): ChunkDraft[] {
  const chunks: ChunkDraft[] = [];
  let current: { startLine: number; endLine: number } | undefined;
  const flush = () => {
    if (!current) return;
    const text = sliceLines(lines, current.startLine, current.endLine);
    chunks.push({
      kind: "section",
      startLine: current.startLine,
      endLine: current.endLine,
      title,
      text,
    });
    current = undefined;
  };
  for (const paragraph of paragraphs) {
    const startLine = current?.startLine ?? paragraph.startLine;
    const fits = sliceLines(lines, startLine, paragraph.endLine).length <= MAX_CHUNK_CHARS;
    if (!fits) flush();
    const text = sliceLines(lines, paragraph.startLine, paragraph.endLine);
    if (text.length > MAX_CHUNK_CHARS) {
      chunks.push(...oversizedChunks(text, paragraph.startLine, title));
      continue;
    }
    current = { startLine: current?.startLine ?? paragraph.startLine, endLine: paragraph.endLine };
  }
  flush();
  return chunks;
}

export function chunkMarkdown(text: string): ExtractedFile {
  const lines = splitLines(text);
  const chunks = findSections(lines).flatMap((section) => chunkSection(lines, section));
  return { chunks, symbols: [], edges: [] };
}
