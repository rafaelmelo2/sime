import { describe, expect, test } from "bun:test";
import { chunkMarkdown } from "../../src/context/markdown-chunker.ts";
import { extractPdf } from "../../src/context/pdf-extract.ts";
import {
  chunkByLines,
  MAX_CHUNK_CHARS,
  WINDOW_LINES,
  WINDOW_OVERLAP_LINES,
} from "../../src/context/text-chunker.ts";

const numbered = (count: number) =>
  Array.from({ length: count }, (_, i) => `line ${i + 1}`).join("\n");

describe("chunkByLines", () => {
  test("janelas de 60 linhas com sobreposição de 8", () => {
    const chunks = chunkByLines(numbered(130));
    expect(chunks.map((c) => [c.startLine, c.endLine])).toEqual([
      [1, WINDOW_LINES],
      [WINDOW_LINES - WINDOW_OVERLAP_LINES + 1, 112],
      [105, 130],
    ]);
    expect(chunks.every((c) => c.kind === "window")).toBe(true);
  });

  test("respeita firstLine e ignora texto só de espaço", () => {
    expect(chunkByLines("a\nb", 10)[0]).toMatchObject({ startLine: 10, endLine: 11 });
    expect(chunkByLines("  \n\n \n")).toEqual([]);
  });

  test("linha gigante é cortada pelo teto de caracteres", () => {
    const chunks = chunkByLines("x".repeat(MAX_CHUNK_CHARS * 2 + 10));
    expect(chunks.length).toBe(3);
    expect(chunks.every((c) => c.text.length <= MAX_CHUNK_CHARS)).toBe(true);
  });
});

describe("chunkMarkdown", () => {
  test("seções com caminho de cabeçalhos e # dentro de código cercado ignorado", () => {
    const text = [
      "Preâmbulo",
      "# Guia",
      "Texto do guia.",
      "## Instalação",
      "```bash",
      "# isto é comentário, não cabeçalho",
      "bun install",
      "```",
      "## Uso",
      "Rode.",
      "# Outro",
      "Fim.",
    ].join("\n");
    const { chunks, symbols, edges } = chunkMarkdown(text);
    expect(symbols).toEqual([]);
    expect(edges).toEqual([]);
    expect(chunks.map((c) => [c.title, c.startLine, c.endLine])).toEqual([
      [undefined, 1, 1],
      ["Guia", 2, 3],
      ["Guia > Instalação", 4, 8],
      ["Guia > Uso", 9, 10],
      ["Outro", 11, 12],
    ]);
    expect(chunks.every((c) => c.kind === "section")).toBe(true);
  });

  test("seção longa é dividida por parágrafos dentro do teto", () => {
    const paragraph = "palavra ".repeat(200).trim();
    const text = `# Longo\n\n${[paragraph, paragraph, paragraph, paragraph].join("\n\n")}\n`;
    const { chunks } = chunkMarkdown(text);
    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks.every((c) => c.text.length <= MAX_CHUNK_CHARS && c.title === "Longo")).toBe(true);
  });
});

const PDF = `%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 300]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>endobj\n4 0 obj<</Length 44>>stream\nBT /F1 18 Tf 20 200 Td (Ola PDF sime) Tj ET\nendstream endobj\n5 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF`;

describe("extractPdf", () => {
  test("um chunk de página com número e linhas", async () => {
    const { chunks } = await extractPdf(new TextEncoder().encode(PDF));
    expect(chunks).toHaveLength(1);
    expect(chunks[0]).toMatchObject({ kind: "page", page: 1, startLine: 1, endLine: 1 });
    expect(chunks[0]?.text).toContain("Ola PDF sime");
  });

  test("página sem texto é ignorada", async () => {
    const empty = PDF.replace("(Ola PDF sime) Tj", "").replace("Length 44", "Length 20");
    const { chunks } = await extractPdf(new TextEncoder().encode(empty));
    expect(chunks).toEqual([]);
  });
});
