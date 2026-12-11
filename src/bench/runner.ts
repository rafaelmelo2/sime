import { join } from "node:path";
import type { Harness } from "../harness/types.ts";
import type { ToolRisk } from "../tools/types.ts";
import { decideApproval } from "./auto-approver.ts";
import { type CheckResult, runChecks } from "./checks.ts";
import type { LlamaTimings } from "./fetch-guard.ts";
import {
  answerText,
  computeTaskMetrics,
  excerpt,
  type TaskMetrics,
  type TaskRun,
  type TimedEvent,
} from "./metrics.ts";
import type { BenchEnvironment, BenchStrategy } from "./strategies.ts";
import type { LoadedTask, TaskSource } from "./task-loader.ts";
import { createTaskWorkspace } from "./workspace-copy.ts";

const MS_PER_SECOND = 1000;
/** Espera curta para a cópia da resposta do llama-server terminar de ser lida. */
const TIMINGS_SETTLE_MS = 100;

/** Contadores que o `fetch` vigiado acumula enquanto a tarefa roda. */
export type BenchProbe = Readonly<{
  /** Devolve os contadores desde a última chamada e zera. */
  takeTimings: () => LlamaTimings[];
  /** Destinos fora da máquina recusados desde a última chamada; zera. */
  takeRemoteAttempts: () => string[];
}>;

export type RunnerOptions = Readonly<{
  env: BenchEnvironment;
  strategy: BenchStrategy;
  tasks: readonly LoadedTask[];
  repeat: number;
  source: TaskSource;
  /** Onde nascem as cópias descartáveis dos fixtures. */
  workDir: string;
  /** Ambiente dos comandos de verificação. */
  checkEnv: Record<string, string | undefined>;
  probe: BenchProbe;
  log: (line: string) => void;
}>;

export type BenchOutcome = Readonly<{ runs: readonly TaskRun[]; aborted: string | null }>;

type ApprovalRecord = Readonly<{ tool: string; approved: boolean; reason: string }>;

/** Responde às aprovações do turno sem pessoa; a decisão sai depois do emit, na ordem certa. */
function autoApprove(
  harness: Harness,
  workspace: string,
  onDecision: (record: ApprovalRecord, isRemote: boolean) => void,
): () => void {
  const risks = new Map<string, ToolRisk>(
    harness.getPermissions().map((entry) => [entry.tool, entry.risk]),
  );
  return harness.bus.on("approval.requested", (event) => {
    const verdict = decideApproval({
      tool: event.tool,
      summary: event.summary,
      risk: risks.get(event.tool),
      workspace,
    });
    onDecision(
      { tool: event.tool, approved: verdict.approve, reason: verdict.reason },
      verdict.isRemote,
    );
    queueMicrotask(() =>
      harness.resolveApproval(event.approvalId, verdict.approve ? "once" : "deny"),
    );
  });
}

function failureOf(
  metrics: TaskMetrics,
  checks: readonly CheckResult[],
  timedOut: boolean,
  remote: readonly string[],
  timeoutSeconds: number,
): string | null {
  if (remote.length > 0) return `chamada remota tentada: ${remote.join(", ")}`;
  if (timedOut) return `tempo esgotado (${timeoutSeconds}s)`;
  if (metrics.turnFailure) return `turno falhou: ${metrics.turnFailure}`;
  const failed = checks.find((check) => !check.passed);
  return failed ? `verificação ${failed.kind}: ${failed.detail}` : null;
}

type Attempt = Readonly<{ task: LoadedTask; attempt: number }>;

async function runAttempt(options: RunnerOptions, { task, attempt }: Attempt) {
  const fixtureDir = join(options.source.fixturesDir, task.fixture);
  const workspace = createTaskWorkspace(fixtureDir, options.workDir, `${task.id}-${attempt}`);
  const remote: string[] = [];
  const approvals: ApprovalRecord[] = [];
  const opened = await options.strategy.createHarness(options.env, workspace.path);
  try {
    const { harness } = opened;
    const indexStart = performance.now();
    await harness.reindexWorkspace();
    const indexMs = performance.now() - indexStart;
    const events: TimedEvent[] = [];
    options.probe.takeTimings();
    options.probe.takeRemoteAttempts();
    const start = performance.now();
    const stopRecording = harness.bus.onAny((event) =>
      events.push({ atMs: performance.now() - start, event }),
    );
    const stopApproving = autoApprove(harness, workspace.path, (record, isRemote) => {
      approvals.push(record);
      if (isRemote) remote.push(`aprovação "${record.tool}"`);
    });
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      harness.cancelTurn();
    }, task.timeoutSeconds * MS_PER_SECOND);
    await harness.sendUserMessage(task.prompt);
    clearTimeout(timer);
    const wallMs = performance.now() - start;
    stopRecording();
    stopApproving();
    await Bun.sleep(TIMINGS_SETTLE_MS);
    const metrics = computeTaskMetrics(events, options.probe.takeTimings(), wallMs);
    if (metrics.remoteSteps > 0) remote.push(`${metrics.remoteSteps} passo(s) no provedor remoto`);
    remote.push(...options.probe.takeRemoteAttempts());
    const answer = answerText(events);
    const checks = await runChecks(task.checks, {
      workspace: workspace.path,
      fixtureDir,
      tasksDir: options.source.tasksDir,
      answer,
      env: options.checkEnv,
    });
    const failure = failureOf(metrics, checks, timedOut, remote, task.timeoutSeconds);
    const run: TaskRun = {
      taskId: task.id,
      category: task.category,
      attempt,
      success: failure === null,
      failure,
      checks,
      metrics,
      answer: excerpt(answer),
      indexMs,
      deniedApprovals: approvals
        .filter((record) => !record.approved)
        .map((record) => `${record.tool}: ${record.reason}`),
    };
    return { run, remote };
  } finally {
    await opened.close();
    workspace.remove();
  }
}

function describeRun(run: TaskRun): string {
  const status = run.success ? "ok   " : "FALHA";
  const wall = (run.metrics.wallMs / MS_PER_SECOND).toFixed(1);
  const index = (run.indexMs / MS_PER_SECOND).toFixed(1);
  const detail = run.failure ? `  ${run.failure.slice(0, 160)}` : "";
  return `${status} ${run.taskId} #${run.attempt}  ${wall}s (índice ${index}s), ${run.metrics.steps} passos, ${run.metrics.toolCalls} ferramentas${detail}`;
}

/**
 * Roda cada tarefa `repeat` vezes, em sequência (a GPU é uma só), cada vez numa cópia nova.
 * Para na primeira tentativa de sair da máquina: o benchmark não pode gastar a nuvem.
 */
export async function runBench(options: RunnerOptions): Promise<BenchOutcome> {
  const runs: TaskRun[] = [];
  for (let attempt = 1; attempt <= options.repeat; attempt++) {
    for (const task of options.tasks) {
      const { run, remote } = await runAttempt(options, { task, attempt });
      runs.push(run);
      options.log(describeRun(run));
      if (remote.length > 0) return { runs, aborted: run.failure };
    }
  }
  return { runs, aborted: null };
}
