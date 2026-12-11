import { estimateTokens } from "../context/types.ts";
import type { ChatMessage } from "../providers/types.ts";
import { userTextForModel, withoutContext } from "./retrieved-context.ts";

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
  // O contexto recuperado vai embrulhado no texto da mensagem: conta como o modelo o recebe.
  const text = message.role === "user" ? userTextForModel(message) : message.content;
  return MESSAGE_OVERHEAD_TOKENS + estimateTokens(text) + calls;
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

/** Depois de um corte de contextos, o histórico fica com no máximo esta fração do orçamento. */
export const CONTEXT_TRIM_TARGET_FRACTION = 0.5;

/**
 * Tira o contexto recuperado das mensagens antigas, da mais antiga para a mais nova, até o total
 * ficar em `targetTokens`. O da última mensagem do usuário fica.
 */
export function omitOldContexts(
  messages: readonly ChatMessage[],
  budgetTokens: number,
): ChatMessage[] {
  const result = [...messages];
  const lastUser = result.findLastIndex((message) => message.role === "user");
  let total = estimateHistoryTokens(result);
  for (let index = 0; index < lastUser && total > budgetTokens; index++) {
    const message = result[index];
    if (message?.role !== "user" || message.retrievedContext === undefined) continue;
    const stripped = withoutContext(message);
    total += estimateMessageTokens(stripped) - estimateMessageTokens(message);
    result[index] = stripped;
  }
  return result;
}

/**
 * Histórico acima do orçamento: corta contextos antigos até a metade dele, de uma vez (ADR 0009).
 * Quem chama guarda o resultado no histórico: o prompt muda uma vez e os próximos turnos voltam a
 * só acrescentar, em vez de mudar no começo a cada turno (cada mudança faz o servidor reler dali
 * em diante).
 */
export function trimOldContexts(
  messages: readonly ChatMessage[],
  budgetTokens: number,
): ChatMessage[] {
  if (estimateHistoryTokens(messages) <= budgetTokens) return [...messages];
  return omitOldContexts(messages, Math.floor(budgetTokens * CONTEXT_TRIM_TARGET_FRACTION));
}

/**
 * Faz o histórico caber no orçamento: primeiro encolhe saídas antigas de ferramenta, depois
 * descarta turnos inteiros do mais antigo ao mais novo (os contextos antigos já saíram antes, por
 * `trimOldContexts`). O último turno nunca sai, e como cada turno começa numa mensagem user, nenhum
 * resultado de ferramenta fica órfão do seu pedido.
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
