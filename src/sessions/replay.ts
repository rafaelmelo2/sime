import type { SimeEvent } from "../events/types.ts";
import type { ChatMessage, ToolCall } from "../providers/types.ts";
import type { StoredEvent } from "./types.ts";

export const INTERRUPTED_TOOL_OUTPUT = "Execução interrompida antes de terminar.";

type AssistantMessage = Extract<ChatMessage, { role: "assistant" }>;

type ReplayState = {
  messages: ChatMessage[];
  /** Passo atual: as chamadas dele entram nesta mensagem mesmo com resultados no meio. */
  step: { index: number; calls: ToolCall[] } | null;
  unanswered: Map<string, string>;
};

function appendCall(state: ReplayState, call: ToolCall): void {
  if (!state.step) {
    state.messages.push({ role: "assistant", content: "", toolCalls: [] });
    state.step = { index: state.messages.length - 1, calls: [] };
  }
  state.step.calls.push(call);
  const message = state.messages[state.step.index] as AssistantMessage;
  state.messages[state.step.index] = { ...message, toolCalls: [...state.step.calls] };
  state.unanswered.set(call.id, call.name);
}

function closeUnanswered(state: ReplayState): void {
  for (const [toolCallId, toolName] of state.unanswered) {
    state.messages.push({
      role: "tool",
      toolCallId,
      toolName,
      content: INTERRUPTED_TOOL_OUTPUT,
      isError: true,
    });
  }
  state.unanswered.clear();
}

/** O contexto recuperado pertence à mensagem do usuário logo antes dele (ADR 0009). */
function attachContext(state: ReplayState, text: string | undefined): void {
  const last = state.messages.at(-1);
  if (text === undefined || text === "" || last?.role !== "user") return;
  state.messages[state.messages.length - 1] = { ...last, retrievedContext: text };
}

function applyEvent(state: ReplayState, { event }: StoredEvent): void {
  if (event.type === "user.message") {
    closeUnanswered(state);
    state.step = null;
    state.messages.push({ role: "user", content: event.text });
  } else if (event.type === "assistant.message") {
    state.messages.push({ role: "assistant", content: event.text, toolCalls: [] });
    state.step = { index: state.messages.length - 1, calls: [] };
  } else if (event.type === "context.retrieved") {
    attachContext(state, event.text);
  } else if (event.type === "tool.called" || event.type === "tool.completed") {
    // Chamadas de subagente (agentRunId) não fazem parte da conversa do orquestrador.
    if (event.agentRunId === undefined) applyToolEvent(state, event);
  }
}

function applyToolEvent(
  state: ReplayState,
  event: Extract<SimeEvent, { type: "tool.called" | "tool.completed" }>,
): void {
  if (event.type === "tool.called") {
    appendCall(state, { id: event.callId, name: event.tool, input: event.input });
  } else {
    state.unanswered.delete(event.callId);
    state.messages.push({
      role: "tool",
      toolCallId: event.callId,
      toolName: event.tool,
      content: event.output,
      isError: !event.ok,
    });
  }
}

/** Reconstrói a conversa do modelo a partir do log; chamadas sem resultado ganham um resultado de erro. */
export function rebuildMessages(events: readonly StoredEvent[]): ChatMessage[] {
  const state: ReplayState = { messages: [], step: null, unanswered: new Map() };
  for (const stored of events) applyEvent(state, stored);
  closeUnanswered(state);
  return state.messages;
}
