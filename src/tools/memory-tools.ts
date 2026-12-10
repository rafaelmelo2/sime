import { z } from "zod";
import { redactString } from "../events/redact.ts";
import type { MemoryAction } from "../events/types.ts";
import { MemoryKindSchema, type MemoryRecord, type MemoryStore } from "../memory/types.ts";
import { DEFAULT_CONTEXT_LIMIT, MAX_CONTEXT_LIMIT } from "./limits.ts";
import { defineTool, type RegisteredTool } from "./registry.ts";

export type MemoryToolsOptions = Readonly<{
  memory: MemoryStore;
  workspace: string;
  getSessionId: () => string;
  onMemoryChanged: (change: Readonly<{ action: MemoryAction; id: number }>) => void;
}>;

function formatMemory(record: MemoryRecord): string {
  return `#${record.id} [${record.scope}/${record.kind}/${record.status}] ${record.text}`;
}

function rememberTool(options: MemoryToolsOptions): RegisteredTool {
  return defineTool({
    name: "remember",
    description:
      "Guarda uma preferência ou decisão durável que o USUÁRIO declarou (ex.: 'sempre use bun'). Não use para resumir a conversa nem para segredos. Fica como inferida até o usuário confirmar em /memory.",
    risk: "internal",
    inputSchema: z.object({
      text: z.string().trim().min(1).describe("A memória, em uma frase curta e autônoma"),
      kind: MemoryKindSchema.describe("preference, decision, fact ou note"),
      scope: z
        .enum(["workspace", "global"])
        .optional()
        .describe("workspace = só este projeto (padrão); global = vale em todos"),
    }),
    describeCall: (input) => `Lembrar: ${input.text}`,
    run: async (input) => {
      if (redactString(input.text) !== input.text) {
        return { ok: false, output: "O texto parece conter um segredo; nada foi guardado." };
      }
      const scope = input.scope ?? "workspace";
      // Inferida: foi o modelo quem concluiu; o usuário confirma por /memory (SPEC §8).
      const record = options.memory.add({
        scope,
        workspace: scope === "workspace" ? options.workspace : null,
        kind: input.kind,
        status: "inferred",
        text: input.text,
        source: options.getSessionId(),
      });
      options.onMemoryChanged({ action: "added", id: record.id });
      return { ok: true, output: `Memória ${record.id} guardada como inferida.` };
    },
  });
}

function recallTool(options: MemoryToolsOptions): RegisteredTool {
  return defineTool({
    name: "recall",
    description:
      "Procura nas memórias guardadas (preferências, decisões, fatos) por assunto. Use quando o pedido puder depender de algo combinado antes.",
    risk: "read",
    inputSchema: z.object({
      query: z.string().min(1).describe("Assunto ou palavras-chave"),
      limit: z.number().int().min(1).max(MAX_CONTEXT_LIMIT).optional(),
    }),
    describeCall: (input) => `Consultar memórias: ${input.query}`,
    run: async (input) => {
      const found = options.memory.search(input.query, {
        workspace: options.workspace,
        limit: input.limit ?? DEFAULT_CONTEXT_LIMIT,
      });
      if (found.length === 0) return { ok: true, output: "Nenhuma memória encontrada." };
      return { ok: true, output: found.map(formatMemory).join("\n") };
    },
  });
}

export function createMemoryTools(options: MemoryToolsOptions): RegisteredTool[] {
  return [rememberTool(options), recallTool(options)];
}
