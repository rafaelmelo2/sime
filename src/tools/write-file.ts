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

export const writeFileTool = defineTool({
  name: "write_file",
  description:
    "Cria um arquivo ou sobrescreve por completo. Para mudanças pequenas em arquivo existente, use edit_file.",
  risk: "write",
  inputSchema: InputSchema,
  describeCall: (input, context) => {
    const path = resolveWritablePath(input.path, context);
    const action = existsSync(path) ? "Sobrescrever" : "Criar";
    return `${action} ${path} (${Buffer.byteLength(input.content)} bytes)`;
  },
  run: async (input, context) => {
    const path = resolveWritablePath(input.path, context);
    const action = existsSync(path) ? "Sobrescrito" : "Criado";
    await mkdir(dirname(path), { recursive: true });
    const bytes = await Bun.write(path, input.content);
    return { ok: true, output: `${action}: ${path} (${bytes} bytes).` };
  },
});
