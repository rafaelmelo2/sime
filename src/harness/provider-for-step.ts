import type { EventBus } from "../events/bus.ts";
import type { ChatMessage, ModelProvider, ToolSpec } from "../providers/types.ts";
import { estimateHistoryTokens } from "./history-budget.ts";
import { messageBudgetFor } from "./turn-budget.ts";

export const LONG_CONTEXT_STATUS = "Contexto grande: usando a janela longa (KV na RAM, mais lento)";

export type StepProviderInput = Readonly<{
  current: ModelProvider;
  longContextProvider?: ModelProvider;
  messages: readonly ChatMessage[];
  tools: readonly ToolSpec[];
  bus: EventBus;
}>;

function fitsProvider(
  provider: ModelProvider,
  messages: readonly ChatMessage[],
  tools: readonly ToolSpec[],
): boolean {
  const budget = messageBudgetFor(provider, tools);
  return budget === null || estimateHistoryTokens(messages) <= budget;
}

/**
 * Provedor do passo: o atual, ou o de janela longa quando as mensagens não cabem na janela do
 * atual. Só vale para provedor local (o remoto não tem esse limite) e o longo fica pelo resto do
 * turno, porque quem chama passa o escolhido de volta como `current`.
 */
export async function chooseStepProvider(input: StepProviderInput): Promise<ModelProvider> {
  const { current, longContextProvider: long, messages, tools, bus } = input;
  if (!long || long === current || current.kind !== "local") return current;
  if (fitsProvider(current, messages, tools)) return current;
  const reason = await long.unavailableReason?.();
  if (reason) {
    bus.emit({ type: "status", message: reason });
    return current;
  }
  bus.emit({ type: "status", message: LONG_CONTEXT_STATUS });
  return long;
}
