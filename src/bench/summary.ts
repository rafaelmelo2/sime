import type { TaskRun } from "./metrics.ts";
import type { TaskCategory } from "./task-schema.ts";

/** Médias por tentativa e somas de um grupo de execuções (uma tarefa ou o total). */
export type RunGroupSummary = Readonly<{
  attempts: number;
  successes: number;
  successRate: number;
  totalWallMs: number;
  medianWallMs: number;
  /** Média só entre as tentativas que tiveram texto; nulo se nenhuma teve. */
  meanFirstTextMs: number | null;
  meanSteps: number;
  meanToolCalls: number;
  toolErrors: number;
  delegations: number;
  validationFailures: number;
  escalations: number;
  remoteSteps: number;
  meanPromptN: number;
  meanCacheN: number;
  meanPredictedN: number;
  totalPromptN: number;
  totalCacheN: number;
  totalPredictedN: number;
}>;

export type TaskSummary = RunGroupSummary & Readonly<{ taskId: string; category: TaskCategory }>;

export type BenchSummary = Readonly<{
  tasks: readonly TaskSummary[];
  total: RunGroupSummary;
}>;

export function median(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? (sorted[middle] ?? 0)
    : ((sorted[middle - 1] ?? 0) + (sorted[middle] ?? 0)) / 2;
}

function mean(values: readonly number[]): number {
  return values.length === 0 ? 0 : values.reduce((sum, value) => sum + value, 0) / values.length;
}

function sum(runs: readonly TaskRun[], pick: (run: TaskRun) => number): number {
  return runs.reduce((total, run) => total + pick(run), 0);
}

export function summarizeGroup(runs: readonly TaskRun[]): RunGroupSummary {
  const successes = runs.filter((run) => run.success).length;
  const firstTexts = runs.flatMap((run) =>
    run.metrics.firstTextMs === null ? [] : [run.metrics.firstTextMs],
  );
  return {
    attempts: runs.length,
    successes,
    successRate: runs.length === 0 ? 0 : successes / runs.length,
    totalWallMs: sum(runs, (run) => run.metrics.wallMs),
    medianWallMs: median(runs.map((run) => run.metrics.wallMs)),
    meanFirstTextMs: firstTexts.length === 0 ? null : mean(firstTexts),
    meanSteps: mean(runs.map((run) => run.metrics.steps)),
    meanToolCalls: mean(runs.map((run) => run.metrics.toolCalls)),
    toolErrors: sum(runs, (run) => run.metrics.toolErrors),
    delegations: sum(runs, (run) => run.metrics.delegations),
    validationFailures: sum(
      runs,
      (run) => run.metrics.validationFailures + run.metrics.planTaskFailures,
    ),
    escalations: sum(runs, (run) => run.metrics.escalations),
    remoteSteps: sum(runs, (run) => run.metrics.remoteSteps),
    meanPromptN: mean(runs.map((run) => run.metrics.llama.promptN)),
    meanCacheN: mean(runs.map((run) => run.metrics.llama.cacheN)),
    meanPredictedN: mean(runs.map((run) => run.metrics.llama.predictedN)),
    totalPromptN: sum(runs, (run) => run.metrics.llama.promptN),
    totalCacheN: sum(runs, (run) => run.metrics.llama.cacheN),
    totalPredictedN: sum(runs, (run) => run.metrics.llama.predictedN),
  };
}

/** Uma linha por tarefa (na ordem em que apareceram) e o total. */
export function summarizeRuns(runs: readonly TaskRun[]): BenchSummary {
  const byTask = new Map<string, { category: TaskCategory; runs: TaskRun[] }>();
  for (const run of runs) {
    const group = byTask.get(run.taskId) ?? { category: run.category, runs: [] };
    group.runs.push(run);
    byTask.set(run.taskId, group);
  }
  const tasks = [...byTask.entries()].map(([taskId, group]) => ({
    taskId,
    category: group.category,
    ...summarizeGroup(group.runs),
  }));
  return { tasks, total: summarizeGroup(runs) };
}
