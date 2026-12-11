import type { IndexProgress } from "../context/engine-types.ts";
import type { SimeEvent } from "../events/types.ts";
import {
  createPlanView,
  formatAgentCompleted,
  formatAgentStarted,
  formatPlan,
  formatValidation,
  isPlanFinished,
  type PlanView,
} from "./agent-format.ts";
import { formatToolCall, OUTPUT_MAX_LENGTH, truncate } from "./tool-format.ts";

export type HeaderVariant = "welcome" | "compact" | "resumed";

/** `summary`: linha discreta de fim de turno ("Pronto em 38s"). */
export type TextKind = "user" | "assistant" | "notice" | "error" | "agent" | "plan" | "summary";

export type ScreenItem =
  | Readonly<{
      id: number;
      kind: TextKind;
      text: string;
    }>
  | Readonly<{
      id: number;
      kind: "header";
      workspace: string;
      modelId: string;
      /** `welcome` só na abertura do sime; `/new` e `/resume` ganham uma linha curta. */
      variant: HeaderVariant;
    }>
  | Readonly<{
      id: number;
      kind: "tool";
      tool: string;
      summary: string;
      ok: boolean;
      /** Sempre guardada (cortada); a tela mostra só com Ctrl+O ligado. */
      output: string;
      /** Chamada de subagente: aparece recuada sob a linha do agente. */
      isNested: boolean;
    }>;

export type PendingTool = Readonly<{
  callId: string;
  tool: string;
  summary: string;
  isNested: boolean;
}>;
export type PendingApproval = Readonly<{ approvalId: string; tool: string; summary: string }>;

export type ScreenState = Readonly<{
  history: readonly ScreenItem[];
  /** Muda quando a sessão troca: a conversa recomeça do zero (e a rolagem volta ao fim). */
  epoch: number;
  streaming: string;
  pendingTools: readonly PendingTool[];
  approval: PendingApproval | null;
  /** Plano em andamento; vira uma linha do histórico quando todas as tarefas terminam. */
  plan: PlanView | null;
  expandOutput: boolean;
  /** Progresso da indexação; nulo quando ociosa. */
  indexProgress: IndexProgress | null;
  nextId: number;
}>;

export type ScreenAction =
  | Readonly<{ kind: "event"; event: SimeEvent }>
  | Readonly<{ kind: "header"; workspace: string; modelId: string; variant: HeaderVariant }>
  | Readonly<{ kind: "notice" | "summary"; text: string }>
  | Readonly<{ kind: "toggle-output" }>;

export function createScreenState(): ScreenState {
  return {
    history: [],
    epoch: 0,
    streaming: "",
    pendingTools: [],
    approval: null,
    plan: null,
    expandOutput: false,
    indexProgress: null,
    nextId: 1,
  };
}

function addText(state: ScreenState, kind: TextKind, text: string): ScreenState {
  const item: ScreenItem = { id: state.nextId, kind, text };
  return { ...state, history: [...state.history, item], nextId: state.nextId + 1 };
}

function addHeader(
  state: ScreenState,
  action: Extract<ScreenAction, { kind: "header" }>,
): ScreenState {
  const { workspace, modelId, variant } = action;
  const item: ScreenItem = { id: state.nextId, kind: "header", workspace, modelId, variant };
  return { ...state, history: [...state.history, item], nextId: state.nextId + 1 };
}

export function reduceScreen(state: ScreenState, action: ScreenAction): ScreenState {
  if (action.kind === "header") return addHeader(state, action);
  if (action.kind === "notice" || action.kind === "summary") {
    return addText(state, action.kind, action.text);
  }
  if (action.kind === "toggle-output") return { ...state, expandOutput: !state.expandOutput };
  if (action.kind === "event") return reduceEvent(state, action.event);
  return state;
}

function reduceEvent(state: ScreenState, event: SimeEvent): ScreenState {
  switch (event.type) {
    case "session.created":
    case "session.resumed":
      return {
        ...createScreenState(),
        epoch: state.epoch + 1,
        expandOutput: state.expandOutput,
        indexProgress: state.indexProgress,
      };
    case "user.message":
      return addText(state, "user", event.text);
    case "assistant.delta":
      return { ...state, streaming: state.streaming + event.text };
    case "assistant.message":
      // Passo só com chamadas de ferramenta chega com texto vazio: não vira linha na tela.
      if (event.text.trim() === "") return { ...state, streaming: "" };
      return addText({ ...state, streaming: "" }, "assistant", event.text);
    case "transcript.replayed":
      return event.entries.reduce((next, entry) => addText(next, entry.role, entry.text), state);
    case "status":
      return event.transient ? state : addText(state, "notice", event.message);
    case "index.progress":
      return { ...state, indexProgress: event.phase === "done" ? null : event };
    case "turn.cancelled":
      return addText(flushPlan({ ...state, streaming: "" }), "notice", "Turno cancelado.");
    case "turn.failed":
      return addText(flushPlan({ ...state, streaming: "" }), "error", event.message);
    default:
      return reduceToolOrApproval(state, event);
  }
}

function reduceToolOrApproval(state: ScreenState, event: SimeEvent): ScreenState {
  switch (event.type) {
    case "tool.called": {
      const pending = {
        callId: event.callId,
        tool: event.tool,
        summary: formatToolCall(event.tool, event.input),
        isNested: event.agentRunId !== undefined,
      };
      return { ...state, pendingTools: [...state.pendingTools, pending] };
    }
    case "tool.completed":
      return completeTool(state, event);
    case "approval.requested":
      return { ...state, approval: event };
    case "approval.resolved":
      return { ...state, approval: null };
    default:
      return reduceAgentEvent(state, event);
  }
}

function flushPlan(state: ScreenState): ScreenState {
  if (!state.plan) return state;
  return addText({ ...state, plan: null }, "plan", formatPlan(state.plan));
}

function updateTask(
  state: ScreenState,
  taskId: string,
  status: "running" | "completed" | "failed" | "skipped",
): ScreenState {
  if (!state.plan) return state;
  const tasks = state.plan.tasks.map((task) => (task.id === taskId ? { ...task, status } : task));
  const next = { ...state, plan: { ...state.plan, tasks } };
  return isPlanFinished(next.plan) ? flushPlan(next) : next;
}

function reduceAgentEvent(state: ScreenState, event: SimeEvent): ScreenState {
  switch (event.type) {
    case "agent.started":
      return addText(state, "agent", formatAgentStarted(event.agentId, event.task));
    case "agent.completed":
      return addText(state, "agent", formatAgentCompleted(event.agentId, event.ok, event.summary));
    case "plan.created":
      return {
        ...flushPlan(state),
        plan: createPlanView(event.planId, event.summary, event.tasks),
      };
    case "task.created":
      return updateTask(state, event.taskId, "running");
    case "task.completed":
      return updateTask(state, event.taskId, "completed");
    case "task.failed":
      // Tarefa pulada por dependência quebrada nunca chegou a rodar: 0 tentativas.
      return updateTask(state, event.taskId, event.attempts === 0 ? "skipped" : "failed");
    case "validation.completed":
      return addText(state, "agent", formatValidation(event));
    default:
      return state;
  }
}

function completeTool(
  state: ScreenState,
  event: Extract<SimeEvent, { type: "tool.completed" }>,
): ScreenState {
  const called = state.pendingTools.find((pending) => pending.callId === event.callId);
  const item: ScreenItem = {
    id: state.nextId,
    kind: "tool",
    tool: event.tool,
    summary: called?.summary ?? "",
    ok: event.ok,
    output: truncate(event.output, OUTPUT_MAX_LENGTH),
    isNested: event.agentRunId !== undefined,
  };
  return {
    ...state,
    history: [...state.history, item],
    pendingTools: state.pendingTools.filter((pending) => pending.callId !== event.callId),
    nextId: state.nextId + 1,
  };
}

const PROGRESS_LABELS: Readonly<Record<IndexProgress["phase"], string>> = {
  discovery: "Indexando {n}/{t} arquivos",
  extraction: "Indexando {n}/{t} arquivos",
  embedding: "Gerando embeddings {n}/{t}",
  done: "",
};

export function formatIndexProgress(progress: IndexProgress): string {
  return PROGRESS_LABELS[progress.phase]
    .replace("{n}", String(progress.processed))
    .replace("{t}", String(progress.total));
}
