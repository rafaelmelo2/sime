import { existsSync } from "node:fs";
import { z } from "zod";
import { resolveWritablePath } from "../permissions/path-guard.ts";
import { MAX_DIFF_LINES } from "./limits.ts";
import { defineTool } from "./registry.ts";

const InputSchema = z.object({
  path: z.string().min(1).describe("Arquivo existente dentro do workspace"),
  old_text: z.string().min(1).describe("Trecho exato a trocar; deve ocorrer uma única vez"),
  new_text: z.string().describe("Texto novo"),
});

export function countOccurrences(content: string, needle: string): number {
  return content.split(needle).length - 1;
}

export function formatShortDiff(oldText: string, newText: string): string {
  const removed = oldText.split("\n").map((line) => `- ${line}`);
  const added = newText.split("\n").map((line) => `+ ${line}`);
  const all = [...removed, ...added];
  const shown = all.slice(0, MAX_DIFF_LINES);
  return all.length > shown.length
    ? [...shown, `... (+${all.length - shown.length} linhas)`].join("\n")
    : shown.join("\n");
}

export const editFileTool = defineTool({
  name: "edit_file",
  description:
    "Troca um trecho exato de um arquivo por outro. old_text deve ocorrer exatamente uma vez; inclua linhas vizinhas se precisar desambiguar. Leia o arquivo antes.",
  risk: "write",
  inputSchema: InputSchema,
  describeCall: (input, context) =>
    `Editar ${resolveWritablePath(input.path, context)}\n${formatShortDiff(input.old_text, input.new_text)}`,
  run: async (input, context) => {
    const path = resolveWritablePath(input.path, context);
    if (!existsSync(path))
      return { ok: false, output: `Arquivo não existe: ${path}. Use write_file para criar.` };
    const content = await Bun.file(path).text();
    const count = countOccurrences(content, input.old_text);
    if (count !== 1) {
      return {
        ok: false,
        output: `old_text deve ocorrer exatamente 1 vez em ${path}, mas ocorre ${count}.`,
      };
    }
    const index = content.indexOf(input.old_text);
    const updated =
      content.slice(0, index) + input.new_text + content.slice(index + input.old_text.length);
    await Bun.write(path, updated);
    return { ok: true, output: `Editado: ${path}.` };
  },
});
