import type { EventBus } from "../events/bus.ts";
import type { SimeEvent } from "../events/types.ts";

/** O que o subagente produz de conversa não deve aparecer na tela nem no replay do chat principal. */
const DROPPED_EVENT_TYPES: ReadonlySet<SimeEvent["type"]> = new Set([
  "assistant.delta",
  "assistant.reasoning.delta",
  "assistant.message",
  "turn.cancelled",
  "turn.failed",
]);

/** Bus do subagente: marca as ferramentas com `agentRunId` e repassa o resto ao bus pai. */
export function createScopedBus(parent: EventBus, runId: string): EventBus {
  function emit(event: SimeEvent): void {
    if (DROPPED_EVENT_TYPES.has(event.type)) return;
    if (
      event.type === "tool.called" ||
      event.type === "tool.completed" ||
      event.type === "turn.activity"
    )
      parent.emit({ ...event, agentRunId: runId });
    else parent.emit(event);
  }
  return { emit, on: parent.on, onAny: parent.onAny };
}
