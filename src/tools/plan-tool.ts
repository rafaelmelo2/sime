import { z } from "zod";
import type { TaskOutcome, TaskPlan } from "../agents/types.ts";
import { defineTool, type RegisteredTool } from "./registry.ts";

const MAX_TASK_OUTPUT_CHARS = 600;

const InputSchema = z.object({
  goal: z.string().min(1).describe("Objetivo completo, com o contexto necessário"),
});

export type PlanToolDeps = Readonly<{
  plan: (goal: string, signal: AbortSignal) => Promise<TaskPlan>;
  execute: (plan: TaskPlan, signal: AbortSignal) => Promise<TaskOutcome[]>;
}>;

function clip(text: string): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length <= MAX_TASK_OUTPUT_CHARS ? flat : `${flat.slice(0, MAX_TASK_OUTPUT_CHARS)}...`;
}

function formatReport(plan: TaskPlan, outcomes: readonly TaskOutcome[]): string {
  const lines = outcomes.map((outcome) => {
    const agent = plan.tasks.find((task) => task.id === outcome.taskId)?.agent ?? "?";
    const attempts = `${outcome.attempts} tentativa(s)`;
    return `- ${outcome.taskId} (${agent}) [${outcome.status}, ${attempts}]: ${clip(outcome.output)}`;
  });
  return `Plano: ${plan.summary}\n${lines.join("\n")}`;
}

export function createPlanTool(deps: PlanToolDeps): RegisteredTool {
  return defineTool({
    name: "run_plan",
    description:
      "Planeja e executa uma tarefa grande, com várias etapas ou que envolve mais de um tipo de trabalho (por exemplo implementar, testar e documentar). Devolve o resultado de cada etapa para você sintetizar a resposta. Para tarefa simples, use delegate_task ou faça direto.",
    risk: "internal",
    inputSchema: InputSchema,
    describeCall: (input) => `Planejar e executar: ${input.goal}`,
    run: async (input, context) => {
      const plan = await deps.plan(input.goal, context.signal);
      const outcomes = await deps.execute(plan, context.signal);
      const failed = outcomes.some((outcome) => outcome.status !== "completed");
      return { ok: !failed, output: formatReport(plan, outcomes) };
    },
  });
}
