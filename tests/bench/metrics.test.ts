import { describe, expect, test } from "bun:test";
import type { CheckResult } from "../../src/bench/checks.ts";
import {
  answerText,
  computeTaskMetrics,
  type TaskRun,
  type TimedEvent,
} from "../../src/bench/metrics.ts";
import { formatSummaryTable } from "../../src/bench/report.ts";
import { median, summarizeRuns } from "../../src/bench/summary.ts";
import type { SimeEvent } from "../../src/events/types.ts";

const usage = (providerId: string): SimeEvent => ({
  type: "usage.recorded",
  providerId,
  inputTokens: 100,
  outputTokens: 10,
  cacheWriteTokens: 0,
  cacheReadTokens: 0,
  costUsd: 0,
});

const TIMELINE: TimedEvent[] = [
  { atMs: 5, event: { type: "user.message", text: "oi" } },
  { atMs: 900, event: usage("local:qwen") },
  { atMs: 950, event: { type: "tool.called", callId: "1", tool: "read_file", input: {} } },
  {
    atMs: 960,
    event: { type: "tool.completed", callId: "1", tool: "read_file", ok: false, output: "x" },
  },
  {
    atMs: 970,
    event: {
      type: "agent.started",
      runId: "r",
      agentId: "a",
      task: "t",
      depth: 1,
      providerId: "p",
    },
  },
  { atMs: 980, event: { type: "approval.resolved", approvalId: "a", approved: false } },
  {
    atMs: 990,
    event: { type: "validation.completed", runId: "r", kind: "checks", passed: false, details: "" },
  },
  { atMs: 1200, event: { type: "assistant.delta", text: "Res" } },
  { atMs: 1300, event: usage("local:qwen") },
  { atMs: 1310, event: { type: "assistant.message", text: "Resposta", providerId: "local:qwen" } },
];

describe("computeTaskMetrics", () => {
  test("conta passos, ferramentas, erros, delegações e tempos", () => {
    const metrics = computeTaskMetrics(
      TIMELINE,
      [
        { promptN: 5000, cacheN: 0, predictedN: 20, promptMs: 30000, predictedMs: 500 },
        { promptN: 300, cacheN: 5000, predictedN: 15, promptMs: 2000, predictedMs: 400 },
      ],
      1400,
    );
    expect(metrics).toMatchObject({
      wallMs: 1400,
      firstTextMs: 1200,
      firstActionMs: 950,
      steps: 2,
      remoteSteps: 0,
      toolCalls: 1,
      toolErrors: 1,
      toolsByName: { read_file: 1 },
      delegations: 1,
      validationFailures: 1,
      approvalsDenied: 1,
      inputTokens: 200,
      outputTokens: 20,
      turnFailure: null,
      cancelled: false,
    });
    expect(metrics.llama).toEqual({
      requests: 2,
      promptN: 5300,
      cacheN: 5000,
      predictedN: 35,
      promptMs: 32000,
      predictedMs: 900,
    });
  });

  test("passo remoto e falha do turno aparecem", () => {
    const metrics = computeTaskMetrics(
      [
        { atMs: 1, event: usage("anthropic:claude-opus-5-5") },
        { atMs: 2, event: { type: "turn.failed", message: "quebrou" } },
      ],
      [],
      10,
    );
    expect(metrics.remoteSteps).toBe(1);
    expect(metrics.turnFailure).toBe("quebrou");
    expect(metrics.firstTextMs).toBeNull();
  });

  test("answerText junta só as mensagens finais do assistente", () => {
    expect(answerText(TIMELINE)).toBe("Resposta");
  });
});

function run(taskId: string, success: boolean, wallMs: number, promptN: number): TaskRun {
  const metrics = computeTaskMetrics(
    TIMELINE,
    [{ promptN, cacheN: 10, predictedN: 5, promptMs: 1, predictedMs: 1 }],
    wallMs,
  );
  const checks: CheckResult[] = [];
  return {
    taskId,
    category: "table",
    attempt: 1,
    success,
    failure: success ? null : "x",
    checks,
    metrics,
    answer: "",
    indexMs: 0,
    deniedApprovals: [],
  };
}

describe("summarizeRuns", () => {
  test("mediana", () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 2, 3])).toBe(2.5);
    expect(median([])).toBe(0);
  });

  test("agrupa por tarefa e soma o total", () => {
    const summary = summarizeRuns([
      run("a", true, 1000, 100),
      run("b", false, 3000, 300),
      run("a", false, 2000, 200),
    ]);
    expect(summary.tasks.map((task) => [task.taskId, task.successes, task.attempts])).toEqual([
      ["a", 1, 2],
      ["b", 0, 1],
    ]);
    expect(summary.tasks[0]?.medianWallMs).toBe(1500);
    expect(summary.tasks[0]?.meanPromptN).toBe(150);
    expect(summary.total).toMatchObject({
      attempts: 3,
      successes: 1,
      totalWallMs: 6000,
      medianWallMs: 2000,
      totalPromptN: 600,
      toolErrors: 3,
      delegations: 3,
      validationFailures: 3,
    });
    const table = formatSummaryTable(summary);
    expect(table).toContain("TOTAL");
    expect(table).toContain("Sucesso: 33% (1/3).");
  });
});
