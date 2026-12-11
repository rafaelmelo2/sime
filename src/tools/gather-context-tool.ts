import { z } from "zod";
import type { AgentRunner } from "../agents/types.ts";
import { defineTool, type RegisteredTool } from "./registry.ts";

/** Teto do dossiê (~2 mil tokens, ADR 0011, decisão 3), em caracteres. */
export const DOSSIER_MAX_CHARS = 8000;

export type GatherContextOptions = Readonly<{
  runAgent: AgentRunner;
  agentId: string;
  /** Profundidade do agente de contexto: 1, chamado pela conversa principal. */
  depth: number;
  /** Guarda o dossiê do turno para o harness anexar às delegações seguintes (decisão 4). */
  onDossier: (dossier: string) => void;
}>;

const InputSchema = z.object({
  question: z
    .string()
    .min(1)
    .describe("Pergunta ou objetivo completo, com nomes e arquivos citados pelo usuário."),
});

export function clipDossier(text: string): string {
  const trimmed = text.trim();
  if (trimmed.length <= DOSSIER_MAX_CHARS) return trimmed;
  return `${trimmed.slice(0, DOSSIER_MAX_CHARS)}\n[dossiê cortado no teto]`;
}

/** Junta o contexto do projeto pelo agente `contextualizer` e devolve o dossiê. */
export function createGatherContextTool(options: GatherContextOptions): RegisteredTool {
  return defineTool({
    name: "gather_context",
    description:
      "Busca no projeto tudo o que a pergunta ou tarefa precisa e devolve um dossiê com caminho:linha, trechos e lacunas. O dossiê vai junto, sozinho, para os agentes de delegate_task e run_plan deste turno.",
    risk: "internal",
    inputSchema: InputSchema,
    describeCall: (input) => `Juntar contexto: ${input.question}`,
    run: async (input, context) => {
      const result = await options.runAgent({
        agentId: options.agentId,
        task: input.question,
        depth: options.depth,
        requireFinalAnswer: true,
        signal: context.signal,
      });
      if (!result.ok) return { ok: false, output: `[contexto falhou] ${result.output}` };
      const dossier = clipDossier(result.output);
      options.onDossier(dossier);
      return { ok: true, output: dossier };
    },
  });
}
