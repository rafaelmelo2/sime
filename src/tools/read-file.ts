import { statSync } from "node:fs";
import { extname } from "node:path";
import { z } from "zod";
import { extractDocxText } from "../context/docx-extract.ts";
import { authorizeRead } from "../permissions/path-guard.ts";
import { MAX_LINE_CHARS, MAX_READ_BYTES, MAX_READ_FILE_SIZE, MAX_READ_LINES } from "./limits.ts";
import { defineTool } from "./registry.ts";

const InputSchema = z.object({
  path: z.string().min(1).describe("Caminho do arquivo, relativo ao workspace ou absoluto"),
  offset: z.number().int().min(1).optional().describe("Primeira linha a ler (começa em 1)"),
  limit: z.number().int().min(1).optional().describe("Quantidade máxima de linhas"),
});

function clipLine(line: string): string {
  return line.length > MAX_LINE_CHARS ? `${line.slice(0, MAX_LINE_CHARS)}[linha cortada]` : line;
}

type Window = Readonly<{ text: string; shown: number; lastLine: number }>;

function buildWindow(lines: readonly string[], start: number, maxLines: number): Window {
  const out: string[] = [];
  let bytes = 0;
  for (let index = start; index < lines.length && out.length < maxLines; index++) {
    const numbered = `${index + 1}\t${clipLine(lines[index] ?? "")}`;
    bytes += Buffer.byteLength(numbered) + 1;
    if (bytes > MAX_READ_BYTES && out.length > 0) break;
    out.push(numbered);
  }
  return { text: out.join("\n"), shown: out.length, lastLine: start + out.length };
}

export function formatFileWindow(content: string, offset = 1, limit = MAX_READ_LINES): string {
  const lines = content.split("\n");
  if (lines.at(-1) === "") lines.pop();
  const window = buildWindow(lines, offset - 1, Math.min(limit, MAX_READ_LINES));
  if (window.lastLine >= lines.length) return window.text;
  const notice = `[cortado: linhas ${offset} a ${window.lastLine} de ${lines.length}; use offset=${window.lastLine + 1} para continuar]`;
  return `${window.text}\n${notice}`;
}

export const readFileTool = defineTool({
  name: "read_file",
  description:
    "Lê um arquivo de texto e devolve as linhas numeradas. Em .docx devolve o texto do documento. Use offset e limit para arquivos grandes.",
  risk: "read",
  inputSchema: InputSchema,
  describeCall: (input) => `Ler ${input.path}`,
  run: async (input, context) => {
    const path = await authorizeRead(input.path, context);
    const size = statSync(path).size;
    if (size > MAX_READ_FILE_SIZE) {
      return {
        ok: false,
        output: `Arquivo grande demais (${size} bytes; máximo ${MAX_READ_FILE_SIZE}). Use search_text.`,
      };
    }
    if (extname(path).toLowerCase() === ".docx") {
      const text = await extractDocxText(await Bun.file(path).bytes());
      return { ok: true, output: formatFileWindow(text, input.offset, input.limit) };
    }
    const content = await Bun.file(path).text();
    if (content.includes("\0")) return { ok: false, output: `"${input.path}" parece binário.` };
    return { ok: true, output: formatFileWindow(content, input.offset, input.limit) };
  },
});
