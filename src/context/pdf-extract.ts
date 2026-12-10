import { extractText, getDocumentProxy } from "unpdf";
import { isBlank, splitByChars } from "./text-chunker.ts";
import type { ChunkDraft, ExtractedFile } from "./types.ts";

function countLines(text: string): number {
  return text.split("\n").length;
}

/** Linhas da página começam em 1; página longa cortada mantém a posição de cada pedaço nela. */
function pageChunks(pageText: string, page: number): ChunkDraft[] {
  return splitByChars(pageText).map((piece) => {
    const startLine = countLines(pageText.slice(0, piece.offset));
    const text = piece.text.trimEnd();
    return { kind: "page", page, startLine, endLine: startLine + countLines(text) - 1, text };
  });
}

/** PDF escaneado não tem texto: as páginas vazias são ignoradas e não há OCR (fora do escopo). */
export async function extractPdf(bytes: Uint8Array): Promise<ExtractedFile> {
  const document = await getDocumentProxy(bytes);
  const { text: pages } = await extractText(document, { mergePages: false });
  const chunks = pages.flatMap((pageText, index) =>
    isBlank(pageText) ? [] : pageChunks(pageText, index + 1),
  );
  return { chunks, symbols: [], edges: [] };
}
