import type { PlannedTask, TaskStatus, ValidationVerdict } from "../agents/types.ts";
import { truncate } from "./tool-format.ts";

const TASK_PREVIEW_LENGTH = 80;
const DETAILS_PREVIEW_LENGTH = 120;

export type PlanTaskView = Readonly<{
  id: string;
  agent: string;
  goal: string;
  status: TaskStatus;
}>;

export type PlanView = Readonly<{
  planId: string;
  summary: string;
  tasks: readonly PlanTaskView[];
}>;

const TASK_MARKS: Readonly<Record<TaskStatus, string>> = {
  pending: "·",
  running: "…",
  completed: "✓",
  failed: "✗",
  skipped: "↷",
};

export function createPlanView(planId: string, summary: string, tasks: readonly PlannedTask[]) {
  const views = tasks.map((task) => ({
    id: task.id,
    agent: task.agent,
    goal: task.goal,
    status: "pending" as const,
  }));
  return { planId, summary, tasks: views } satisfies PlanView;
}

export function formatPlan(plan: PlanView): string {
  const lines = plan.tasks.map(
    (task, index) =>
      `  ${index + 1}. ${TASK_MARKS[task.status]} ${task.agent}: ${truncate(task.goal, TASK_PREVIEW_LENGTH)}`,
  );
  return [`Plano: ${plan.summary}`, ...lines].join("\n");
}

export function isPlanFinished(plan: PlanView): boolean {
  return plan.tasks.every((task) => task.status !== "pending" && task.status !== "running");
}

export function formatAgentStarted(agentId: string, task: string): string {
  return `→ ${agentId}: ${truncate(task, TASK_PREVIEW_LENGTH)}`;
}

export function formatAgentCompleted(agentId: string, ok: boolean, summary: string): string {
  if (ok) return `✓ ${agentId} concluiu`;
  return `✗ ${agentId} falhou: ${truncate(summary, DETAILS_PREVIEW_LENGTH)}`;
}

export function formatValidation(verdict: ValidationVerdict): string {
  const outcome = verdict.passed ? "passou" : "reprovou";
  return `validação (${verdict.kind}): ${outcome}: ${truncate(verdict.details, DETAILS_PREVIEW_LENGTH)}`;
}
