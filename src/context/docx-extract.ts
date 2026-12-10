import mammoth from "mammoth";
import { chunkByLines } from "./text-chunker.ts";
import type { ExtractedFile } from "./types.ts";

/**
 * Texto puro do DOCX via mammoth (`extractRawText`): sem HTML, então nada de
 * marcação vinda do documento chega ao modelo. Parágrafos saem separados por
 * linha em branco; tabelas viram uma célula por parágrafo.
 */
export async function extractDocxText(bytes: Uint8Array): Promise<string> {
  try {
    const result = await mammoth.extractRawText({ buffer: Buffer.from(bytes) });
    return result.value.replace(/\n{3,}/g, "\n\n").trim();
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(`DOCX ilegível (${reason}); esperado um arquivo .docx válido.`);
  }
}

/** DOCX não tem páginas no arquivo: indexa por janelas de linhas, como texto. */
export async function extractDocx(bytes: Uint8Array): Promise<ExtractedFile> {
  const text = await extractDocxText(bytes);
  return { chunks: text === "" ? [] : chunkByLines(text), symbols: [], edges: [] };
}
