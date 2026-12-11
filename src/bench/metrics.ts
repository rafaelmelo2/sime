import type { SimeEvent } from "../events/types.ts";
import { isRemoteProviderId } from "../providers/pricing.ts";
import type { CheckResult } from "./checks.ts";
import type { LlamaTimings } from "./fetch-guard.ts";
import type { TaskCategory } from "./task-schema.ts";

/** Evento do harness com o instante, em ms desde o envio do pedido. */
export type TimedEvent = Readonly<{ atMs: number; event: SimeEvent }>;

export type LlamaTotals = Readonly<{
  requests: number;
  promptN: number;
  cacheN: number;
  predictedN: number;
  promptMs: number;
  predictedMs: number;
}>;

export type TaskMetrics = Readonly<{
  wallMs: number;
  /** Primeiro texto do assistente na tela; nulo se não houve texto. */
  firstTextMs: number | null;
  /** Primeira saída do modelo (texto ou chamada de ferramenta). */
  firstActionMs: number | null;
  /** Passos de modelo (um `usage.recorded` por passo, inclusive de subagentes). */
  steps: number;
  remoteSteps: number;
  toolCalls: number;
  toolErrors: number;
  toolsByName: Readonly<Record<string, number>>;
  delegations: number;
  validationFailures: number;
  planTaskFailures: number;
  escalations: number;
  approvalsGranted: number;
  approvalsDenied: number;
  /** Tokens como o harness os registra (`usage.recorded`). */
  inputTokens: number;
  outputTokens: number;
  /** Contadores do próprio llama-server. */
  llama: LlamaTotals;
  turnFailure: string | null;
  cancelled: boolean;
}>;

export type TaskRun = Readonly<{
  taskId: string;
  category: TaskCategory;
  /** 1 a N, do `--repeat`. */
  attempt: number;
  success: boolean;
  /** Por que falhou (tempo esgotado, turno com erro, verificação, chamada remota). */
  failure: string | null;
  checks: readonly CheckResult[];
  metrics: TaskMetrics;
  /** Respostas do assistente, cortadas, para conferir à mão. */
  answer: string;
  /** Indexação da cópia antes do pedido; fora do tempo de parede. */
  indexMs: number;
  /** Aprovações negadas pelo aprovador automático, com o motivo. */
  deniedApprovals: readonly string[];
}>;

const ANSWER_EXCERPT_CHARS = 1500;

export function sumTimings(list: readonly LlamaTimings[]): LlamaTotals {
  return list.reduce<LlamaTotals>(
    (total, item) => ({
      requests: total.requests + 1,
      promptN: total.promptN + item.promptN,
      cacheN: total.cacheN + item.cacheN,
      predictedN: total.predictedN + item.predictedN,
      promptMs: total.promptMs + item.promptMs,
      predictedMs: total.predictedMs + item.predictedMs,
    }),
    { requests: 0, promptN: 0, cacheN: 0, predictedN: 0, promptMs: 0, predictedMs: 0 },
  );
}

/** Respostas da conversa principal no turno, na ordem (os subagentes não entram). */
export function answerText(events: readonly TimedEvent[]): string {
  return events
    .flatMap(({ event }) =>
      event.type === "assistant.message" && event.text.trim() !== "" ? [event.text] : [],
    )
    .join("\n\n");
}

export function excerpt(text: string): string {
  return text.length <= ANSWER_EXCERPT_CHARS ? text : `${text.slice(0, ANSWER_EXCERPT_CHARS)}...`;
}

function firstAt(events: readonly TimedEvent[], match: (event: SimeEvent) => boolean) {
  return events.find(({ event }) => match(event))?.atMs ?? null;
}

function count(events: readonly TimedEvent[], match: (event: SimeEvent) => boolean): number {
  return events.filter(({ event }) => match(event)).length;
}

function toolsByName(events: readonly TimedEvent[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const { event } of events)
    if (event.type === "tool.called") counts[event.tool] = (counts[event.tool] ?? 0) + 1;
  return counts;
}

function lastFailure(events: readonly TimedEvent[]): string | null {
  const failed = events.findLast(({ event }) => event.type === "turn.failed")?.event;
  return failed?.type === "turn.failed" ? failed.message : null;
}

/** Métricas de uma tarefa a partir dos eventos do turno e dos contadores do servidor. */
export function computeTaskMetrics(
  events: readonly TimedEvent[],
  timings: readonly LlamaTimings[],
  wallMs: number,
): TaskMetrics {
  const usage = events.flatMap(({ event }) => (event.type === "usage.recorded" ? [event] : []));
  return {
    wallMs,
    firstTextMs: firstAt(events, (event) => event.type === "assistant.delta"),
    firstActionMs: firstAt(
      events,
      (event) => event.type === "assistant.delta" || event.type === "tool.called",
    ),
    steps: usage.length,
    remoteSteps: usage.filter((event) => isRemoteProviderId(event.providerId)).length,
    toolCalls: count(events, (event) => event.type === "tool.called"),
    toolErrors: count(events, (event) => event.type === "tool.completed" && !event.ok),
    toolsByName: toolsByName(events),
    delegations: count(events, (event) => event.type === "agent.started"),
    validationFailures: count(
      events,
      (event) => event.type === "validation.completed" && !event.passed,
    ),
    planTaskFailures: count(events, (event) => event.type === "task.failed"),
    escalations: count(events, (event) => event.type === "model.escalated"),
    approvalsGranted: count(
      events,
      (event) => event.type === "approval.resolved" && event.approved,
    ),
    approvalsDenied: count(
      events,
      (event) => event.type === "approval.resolved" && !event.approved,
    ),
    inputTokens: usage.reduce((sum, event) => sum + event.inputTokens, 0),
    outputTokens: usage.reduce((sum, event) => sum + event.outputTokens, 0),
    llama: sumTimings(timings),
    turnFailure: lastFailure(events),
    cancelled: events.some(({ event }) => event.type === "turn.cancelled"),
  };
}
