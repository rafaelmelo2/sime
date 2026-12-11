import type {
  AgentRunner,
  AgentRunResult,
  PlannedTask,
  TaskOutcome,
  TaskPlan,
  ValidationVerdict,
} from "../agents/types.ts";
import type { EventBus } from "../events/bus.ts";
import { createNoEscalation, type Escalation } from "../orchestrator/escalation.ts";
import { runSupervised } from "../orchestrator/supervised-run.ts";
import { topologicalOrder } from "./task-graph.ts";

export const DEFAULT_MAX_ATTEMPTS = 2;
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
  /** Escada de escalada por agente (SPEC §10); sem ela, só há tentativas locais. */
  escalationFor?: (agentId: string) => Escalation;
  /** Dossiê do turno (ADR 0011, decisão 4), anexado a todas as tarefas antes das dependências. */
  sharedContext?: string;
  // Fase 6 (execução paralela): um limite de concorrência entra aqui; hoje a execução é sequencial.
}>;

type Context = ExecutePlanRequest & { maxAttempts: number };

export function clipText(text: string, limit: number): string {
  return text.length <= limit ? text : `${text.slice(0, limit)}\n[cortado]`;
}

function buildExtraContext(
  task: PlannedTask,
  outcomes: ReadonlyMap<string, TaskOutcome>,
  shared: string | undefined,
): string | undefined {
  const parts = task.dependsOn.map((id) => {
    const output = clipText(outcomes.get(id)?.output ?? "", MAX_DEPENDENCY_CHARS);
    return `Resultado da tarefa ${id}:\n${output}`;
  });
  if (shared) parts.unshift(shared);
  return parts.length > 0 ? parts.join("\n\n") : undefined;
}

async function runTask(
  context: Context,
  task: PlannedTask,
  outcomes: ReadonlyMap<string, TaskOutcome>,
): Promise<TaskOutcome> {
  const { validate } = context;
  const outcome = await runSupervised({
    runAgent: context.runAgent,
    validate: validate && ((result) => validate(task, result)),
    request: {
      agentId: task.agent,
      task: task.goal,
      extraContext: buildExtraContext(task, outcomes, context.sharedContext),
      depth: context.depth,
      signal: context.signal,
    },
    maxAttempts: context.maxAttempts,
    escalation: context.escalationFor?.(task.agent) ?? createNoEscalation(context.bus),
  });
  if (outcome.kind === "passed") return complete(context, task, outcome.output, outcome.attempts);
  if (outcome.kind === "cancelled") return skip(context, task, "cancelado", outcome.attempts);
  return fail(context, task, outcome.reason, outcome.attempts);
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
