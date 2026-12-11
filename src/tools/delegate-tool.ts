import { z } from "zod";
import type { AgentCatalog, AgentRunner } from "../agents/types.ts";
import { clipToolOutput } from "./context-tools.ts";
import { defineTool, type RegisteredTool } from "./registry.ts";

export type DelegateToolOptions = Readonly<{
  runAgent: AgentRunner;
  catalog: AgentCatalog;
  /** Profundidade do agente que será criado: 1 quando quem delega é a conversa principal. */
  depth: number;
  /** Signal do turno; sem ele, usa o do contexto da chamada. */
  getSignal?: () => AbortSignal | undefined;
  /** Dossiê do turno (ADR 0011, decisão 4): vai junto da tarefa sem o modelo precisar copiá-lo. */
  getSharedContext?: () => string | undefined;
}>;

const DelegateInputSchema = z.object({
  agent: z.string().min(1).describe("Id do agente que fará a tarefa."),
  task: z.string().min(1).describe("Tarefa completa e autocontida: o agente não vê esta conversa."),
});

/** Delega uma tarefa a um agente especializado e devolve o resumo dele. */
export function createDelegateTool(options: DelegateToolOptions): RegisteredTool {
  const ids = options.catalog.list().map((agent) => agent.id);
  return defineTool({
    name: "delegate_task",
    description: `Delega uma tarefa a um agente especializado e devolve o resumo do que ele fez. Agentes: ${ids.join(", ")}.`,
    risk: "internal",
    inputSchema: DelegateInputSchema,
    describeCall: (input) => `Delegar a ${input.agent}: ${input.task}`,
    run: async (input, context) => {
      const shared = options.getSharedContext?.();
      const result = await options.runAgent({
        agentId: input.agent,
        task: input.task,
        ...(shared ? { extraContext: shared } : {}),
        depth: options.depth,
        signal: options.getSignal?.() ?? context.signal,
      });
      const label = result.ok ? "ok" : "falhou";
      return {
        ok: result.ok,
        output: clipToolOutput(`[agente ${result.agentId} ${label}]\n${result.output}`),
      };
    },
  });
}
