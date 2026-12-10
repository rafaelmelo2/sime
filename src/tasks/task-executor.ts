import type {
  AgentRunner,
  AgentRunResult,
  PlannedTask,
  TaskOutcome,
  TaskPlan,
  ValidationVerdict,
} from "../agents/types.ts";
import type { EventBus } from "../events/bus.ts";
import { topologicalOrder } from "./task-graph.ts";

const DEFAULT_MAX_ATTEMPTS = 2;
const MAX_DEPENDENCY_CHARS = 2000;
const MAX_SUMMARY_CHARS = 300;

export type ValidateTask = (
  task: PlannedTask,
  result: AgentRunResult,
) => Promise<ValidationVerdict | null>;

export type ExecutePlanRequest = Readonly<{
  plan: TaskPlan;
  planId: string;
  runAgent: AgentRunner;
  validate?: ValidateTask;
  bus: EventBus;
  signal: AbortSignal;
  depth: number;
  maxAttempts?: number;
  // Fase 6 (execução paralela): um limite de concorrência entra aqui; hoje a execução é sequencial.
}>;

type Context = ExecutePlanRequest & { maxAttempts: number };

export function clipText(text: string, limit: number): string {
  return text.length <= limit ? text : `${text.slice(0, limit)}\n[cortado]`;
}

function buildExtraContext(
  task: PlannedTask,
  outcomes: ReadonlyMap<string, TaskOutcome>,
  retryReason: string | undefined,
): string | undefined {
  const parts = task.dependsOn.map((id) => {
    const output = clipText(outcomes.get(id)?.output ?? "", MAX_DEPENDENCY_CHARS);
    return `Resultado da tarefa ${id}:\n${output}`;
  });
  if (retryReason) parts.push(`A tentativa anterior foi reprovada: ${retryReason}\nCorrija.`);
  return parts.length > 0 ? parts.join("\n\n") : undefined;
}

type AttemptResult = { passed: true; output: string } | { passed: false; reason: string };

async function attemptTask(
  context: Context,
  task: PlannedTask,
  extraContext: string | undefined,
): Promise<AttemptResult> {
  const result = await context.runAgent({
    agentId: task.agent,
    task: task.goal,
    extraContext,
    depth: context.depth,
    signal: context.signal,
  });
  if (!result.ok) return { passed: false, reason: `o agente falhou: ${result.output}` };
  const verdict = await context.validate?.(task, result);
  if (verdict && !verdict.passed)
    return { passed: false, reason: `validação (${verdict.kind}) reprovou: ${verdict.details}` };
  return { passed: true, output: result.output };
}

async function runTask(
  context: Context,
  task: PlannedTask,
  outcomes: ReadonlyMap<string, TaskOutcome>,
): Promise<TaskOutcome> {
  let reason: string | undefined;
  for (let attempt = 1; attempt <= context.maxAttempts; attempt++) {
    if (context.signal.aborted) return skip(context, task, "cancelado", attempt - 1);
    try {
      const result = await attemptTask(context, task, buildExtraContext(task, outcomes, reason));
      if (result.passed) return complete(context, task, result.output, attempt);
      reason = result.reason;
    } catch (error) {
      if (context.signal.aborted) return skip(context, task, "cancelado", attempt);
      reason = (error as Error).message;
    }
  }
  return fail(context, task, reason ?? "falha desconhecida", context.maxAttempts);
}

function complete(context: Context, task: PlannedTask, output: string, attempts: number) {
  const summary = clipText(output, MAX_SUMMARY_CHARS);
  context.bus.emit({
    type: "task.completed",
    planId: context.planId,
    taskId: task.id,
    attempts,
    summary,
  });
  return { taskId: task.id, status: "completed", output, attempts } satisfies TaskOutcome;
}

function fail(context: Context, task: PlannedTask, reason: string, attempts: number) {
  const { planId, bus } = context;
  bus.emit({ type: "task.failed", planId, taskId: task.id, attempts, reason });
  return { taskId: task.id, status: "failed", output: reason, attempts } satisfies TaskOutcome;
}

function skip(context: Context, task: PlannedTask, reason: string, attempts: number) {
  const { planId, bus } = context;
  bus.emit({ type: "task.failed", planId, taskId: task.id, attempts, reason });
  return { taskId: task.id, status: "skipped", output: reason, attempts } satisfies TaskOutcome;
}

function findBrokenDependency(
  task: PlannedTask,
  outcomes: ReadonlyMap<string, TaskOutcome>,
): string | undefined {
  return task.dependsOn.find((id) => outcomes.get(id)?.status !== "completed");
}

/** Executa o plano em ordem topológica, uma tarefa por vez (SPEC §6.2: GPU de 4 GB). */
export async function executePlan(request: ExecutePlanRequest): Promise<TaskOutcome[]> {
  const context: Context = { ...request, maxAttempts: request.maxAttempts ?? DEFAULT_MAX_ATTEMPTS };
  const { bus, planId, plan } = context;
  bus.emit({ type: "plan.created", planId, summary: plan.summary, tasks: plan.tasks });
  const outcomes = new Map<string, TaskOutcome>();
  for (const task of topologicalOrder(plan)) {
    bus.emit({
      type: "task.created",
      planId,
      taskId: task.id,
      agentId: task.agent,
      goal: task.goal,
    });
    const broken = findBrokenDependency(task, outcomes);
    const outcome = context.signal.aborted
      ? skip(context, task, "cancelado", 0)
      : broken
        ? skip(context, task, `dependência ${broken} falhou`, 0)
        : await runTask(context, task, outcomes);
    outcomes.set(task.id, outcome);
  }
  return [...outcomes.values()];
}
