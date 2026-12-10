import { estimateTokens } from "../context/types.ts";
import type { ChatMessage } from "../providers/types.ts";

/** Turnos mais recentes que mantêm as saídas de ferramenta completas. */
export const RECENT_TURNS_KEPT_WHOLE = 2;
const MESSAGE_OVERHEAD_TOKENS = 4;

export function omittedToolOutput(toolName: string): string {
  return `[saída de ${toolName} omitida para caber no contexto; chame de novo se precisar]`;
}

export function estimateMessageTokens(message: ChatMessage): number {
  const calls =
    message.role === "assistant"
      ? message.toolCalls.reduce(
          (sum, call) => sum + estimateTokens(`${call.name}${JSON.stringify(call.input)}`),
          0,
        )
      : 0;
  return MESSAGE_OVERHEAD_TOKENS + estimateTokens(message.content) + calls;
}

export function estimateHistoryTokens(messages: readonly ChatMessage[]): number {
  return messages.reduce((sum, message) => sum + estimateMessageTokens(message), 0);
}

/** Um turno vai de uma mensagem user até antes da próxima; mensagens soltas antes da primeira user ficam no primeiro turno. */
function splitTurns(messages: readonly ChatMessage[]): ChatMessage[][] {
  const turns: ChatMessage[][] = [];
  for (const message of messages) {
    const current = turns.at(-1);
    if (message.role === "user" || !current) turns.push([message]);
    else current.push(message);
  }
  return turns;
}

function omitToolOutputs(turn: readonly ChatMessage[]): ChatMessage[] {
  return turn.map((message) =>
    message.role === "tool"
      ? { ...message, content: omittedToolOutput(message.toolName), isError: false }
      : message,
  );
}

/** Passo 1: troca as saídas de ferramenta fora dos últimos turnos por um aviso curto. */
export function omitOldToolOutputs(messages: readonly ChatMessage[]): ChatMessage[] {
  const turns = splitTurns(messages);
  const firstRecent = Math.max(0, turns.length - RECENT_TURNS_KEPT_WHOLE);
  return turns.flatMap((turn, index) => (index < firstRecent ? omitToolOutputs(turn) : turn));
}

/**
 * Faz o histórico caber no orçamento: primeiro encolhe saídas antigas de ferramenta, depois
 * descarta turnos inteiros do mais antigo ao mais novo. O último turno nunca sai, e como cada
 * turno começa numa mensagem user, nenhum resultado de ferramenta fica órfão do seu pedido.
 */
export function fitHistoryToBudget(
  messages: readonly ChatMessage[],
  budgetTokens: number,
): ChatMessage[] {
  if (estimateHistoryTokens(messages) <= budgetTokens) return [...messages];
  const turns = splitTurns(omitOldToolOutputs(messages));
  let total = turns.reduce((sum, turn) => sum + estimateHistoryTokens(turn), 0);
  while (total > budgetTokens && turns.length > 1) {
    const dropped = turns.shift() ?? [];
    total -= estimateHistoryTokens(dropped);
  }
  return turns.flat();
}
