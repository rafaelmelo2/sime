import type { IndexProgress } from "../context/engine-types.ts";
import type { SimeEvent } from "../events/types.ts";
import { OUTPUT_MAX_LENGTH, summarizeToolInput, truncate } from "./tool-format.ts";

export type ScreenItem =
  | Readonly<{
      id: number;
      kind: "header" | "user" | "assistant" | "notice" | "error";
      text: string;
    }>
  | Readonly<{
      id: number;
      kind: "tool";
      tool: string;
      summary: string;
      ok: boolean;
      output: string | null;
    }>;

export type PendingTool = Readonly<{ callId: string; tool: string; summary: string }>;
export type PendingApproval = Readonly<{ approvalId: string; tool: string; summary: string }>;

export type ScreenState = Readonly<{
  history: readonly ScreenItem[];
  /** Muda quando a sessão troca, para o <Static> recomeçar do zero. */
  epoch: number;
  streaming: string;
  pendingTools: readonly PendingTool[];
  approval: PendingApproval | null;
  expandOutput: boolean;
  /** Progresso da indexação; nulo quando ociosa. */
  indexProgress: IndexProgress | null;
  nextId: number;
}>;

export type ScreenAction =
  | Readonly<{ kind: "event"; event: SimeEvent }>
  | Readonly<{ kind: "header"; text: string }>
  | Readonly<{ kind: "notice"; text: string }>
  | Readonly<{ kind: "toggle-output" }>;

export function createScreenState(): ScreenState {
  return {
    history: [],
    epoch: 0,
    streaming: "",
    pendingTools: [],
    approval: null,
    expandOutput: false,
    indexProgress: null,
    nextId: 1,
  };
}

type TextKind = "header" | "user" | "assistant" | "notice" | "error";

function addText(state: ScreenState, kind: TextKind, text: string): ScreenState {
  const item: ScreenItem = { id: state.nextId, kind, text };
  return { ...state, history: [...state.history, item], nextId: state.nextId + 1 };
}

export function reduceScreen(state: ScreenState, action: ScreenAction): ScreenState {
  if (action.kind === "header") return addText(state, "header", action.text);
  if (action.kind === "notice") return addText(state, "notice", action.text);
  if (action.kind === "toggle-output") return { ...state, expandOutput: !state.expandOutput };
  return reduceEvent(state, action.event);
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
    case "model.loaded":
      return addText(state, "notice", `Modelo carregado: ${event.modelId}`);
    case "status":
      return addText(state, "notice", event.message);
    case "index.progress":
      return { ...state, indexProgress: event.phase === "done" ? null : event };
    case "turn.cancelled":
      return addText({ ...state, streaming: "" }, "notice", "Turno cancelado.");
    case "turn.failed":
      return addText({ ...state, streaming: "" }, "error", `Falha: ${event.message}`);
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
        summary: summarizeToolInput(event.input),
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
    // A saída é fixada na conclusão: itens do <Static> não re-renderizam ao alternar Ctrl+O.
    output: state.expandOutput ? truncate(event.output, OUTPUT_MAX_LENGTH) : null,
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
