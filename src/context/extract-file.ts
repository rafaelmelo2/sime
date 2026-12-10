import type { CodeParser } from "./code-parser.ts";
import { extractDocx } from "./docx-extract.ts";
import { languageForId } from "./languages.ts";
import { chunkMarkdown } from "./markdown-chunker.ts";
import { extractPdf } from "./pdf-extract.ts";
import { chunkByLines } from "./text-chunker.ts";
import type { DiscoveredFile, ExtractedFile } from "./types.ts";

async function extractCode(
  file: DiscoveredFile,
  absolutePath: string,
  parser: CodeParser,
): Promise<ExtractedFile> {
  const language = file.language ? languageForId(file.language) : undefined;
  if (!language) {
    throw new Error(`Arquivo de código sem linguagem conhecida: recebi "${file.language}".`);
  }
  const source = await Bun.file(absolutePath).text();
  if (!language.queries) return { chunks: chunkByLines(source), symbols: [], edges: [] };
  return parser.extract(language, source);
}

/** Despacha por tipo. Falha de um arquivo vira erro com o caminho; quem chama decide o que fazer. */
export async function extractFile(
  file: DiscoveredFile,
  absolutePath: string,
  parser: CodeParser,
): Promise<ExtractedFile> {
  try {
    if (file.kind === "markdown") return chunkMarkdown(await Bun.file(absolutePath).text());
    if (file.kind === "pdf") return await extractPdf(await Bun.file(absolutePath).bytes());
    if (file.kind === "docx") return await extractDocx(await Bun.file(absolutePath).bytes());
    return await extractCode(file, absolutePath, parser);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(`Falha ao extrair "${file.path}" (${file.kind}): ${reason}`, { cause: error });
  }
}
