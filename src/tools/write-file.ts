import { existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { dirname } from "node:path";
import { z } from "zod";
import { resolveWritablePath } from "../permissions/path-guard.ts";
import { defineTool } from "./registry.ts";

const InputSchema = z.object({
  path: z.string().min(1).describe("Caminho dentro do workspace"),
  content: z.string().describe("Conteúdo completo do arquivo"),
});

const PREVIEW_LINES = 6;
const PREVIEW_LINE_CHARS = 160;

/** Primeiras linhas do conteúdo, para quem aprova saber o que vai ser gravado. */
export function contentPreview(content: string): string[] {
  const lines = content.replace(/\n$/, "").split("\n");
  if (content === "") return ["│ (arquivo vazio)"];
  const shown = lines
    .slice(0, PREVIEW_LINES)
    .map(
      (line) =>
        `│ ${line.length > PREVIEW_LINE_CHARS ? `${line.slice(0, PREVIEW_LINE_CHARS - 1)}…` : line}`,
    );
  const hidden = lines.length - shown.length;
  return hidden > 0 ? [...shown, `… (+${hidden} linhas)`] : shown;
}

export const writeFileTool = defineTool({
  name: "write_file",
  description:
    "Cria um arquivo ou sobrescreve por completo. Para mudanças pequenas em arquivo existente, use edit_file.",
  risk: "write",
  inputSchema: InputSchema,
  describeCall: (input, context) => {
    const path = resolveWritablePath(input.path, context);
    const action = existsSync(path) ? "Sobrescrever" : "Criar";
    const header = `${action} ${path} (${Buffer.byteLength(input.content)} bytes)`;
    return [header, ...contentPreview(input.content)].join("\n");
  },
  run: async (input, context) => {
    const path = resolveWritablePath(input.path, context);
    const action = existsSync(path) ? "Sobrescrito" : "Criado";
    await mkdir(dirname(path), { recursive: true });
    const bytes = await Bun.write(path, input.content);
    return { ok: true, output: `${action}: ${path} (${bytes} bytes).` };
  },
});
