import { CHARS_PER_TOKEN, estimateTokens } from "../context/types.ts";
import type { ChatMessage, ModelProvider, ToolSpec } from "../providers/types.ts";
import { estimateHistoryTokens, fitHistoryToBudget, omittedToolOutput } from "./history-budget.ts";

/**
 * A estimativa por caracteres erra para menos em HTML e código denso (o tokenizador real
 * gasta mais tokens por caractere ali): uma folga fixa da janela evita o HTTP 400 do llama-server.
 */
export const WINDOW_SAFETY_FRACTION = 0.15;
/** Argumento de chamada antiga acima disto vira um aviso curto (ex.: write_file com o arquivo inteiro). */
export const MAX_OLD_ARGUMENT_CHARS = 400;
const MIN_KEPT_OUTPUT_CHARS = 200;
/** Cobre o overhead fixo por mensagem e o arredondamento da estimativa. */
const MESSAGE_SLACK_TOKENS = 8;
const TRUNCATED_NOTICE =
  "\n[saída cortada para caber no contexto; leia por partes com offset e limit]";

type ToolMessage = Extract<ChatMessage, { role: "tool" }>;
type AssistantMessage = Extract<ChatMessage, { role: "assistant" }>;

/** Tokens que sobram para as mensagens depois das ferramentas, da saída e da folga. */
export function messageBudgetFor(
  provider: ModelProvider,
  tools: readonly ToolSpec[],
): number | null {
  if (provider.contextTokens === undefined) return null;
  const reserved =
    estimateTokens(JSON.stringify(tools)) +
    provider.maxOutputTokens +
    Math.ceil(provider.contextTokens * WINDOW_SAFETY_FRACTION);
  return Math.max(0, provider.contextTokens - reserved);
}

function shrinkArgument(value: unknown): unknown {
  if (typeof value !== "string" || value.length <= MAX_OLD_ARGUMENT_CHARS) return value;
  return `[omitido para caber no contexto: ${value.length} caracteres]`;
}

function shrinkCallInputs(message: AssistantMessage): AssistantMessage {
  const toolCalls = message.toolCalls.map((call) => {
    if (typeof call.input !== "object" || call.input === null) return call;
    const entries = Object.entries(call.input).map(([key, value]) => [key, shrinkArgument(value)]);
    return { ...call, input: Object.fromEntries(entries) };
  });
  return { ...message, toolCalls };
}

function omitOutput(message: ToolMessage): ToolMessage {
  return { ...message, content: omittedToolOutput(message.toolName), isError: false };
}

function lastToolIndex(messages: readonly ChatMessage[]): number {
  return messages.findLastIndex((message) => message.role === "tool");
}

/** Passo 1: saídas e argumentos grandes do turno, exceto a saída mais recente, viram avisos curtos. */
function compactOlderSteps(messages: readonly ChatMessage[], from: number): ChatMessage[] {
  const keep = lastToolIndex(messages);
  return messages.map((message, index) => {
    if (index < from || index === keep) return message;
    if (message.role === "tool") return omitOutput(message);
    return message.role === "assistant" ? shrinkCallInputs(message) : message;
  });
}

/** Passo 2: corta a saída mais recente ao que ainda cabe, avisando o modelo. */
function truncateLatestOutput(messages: readonly ChatMessage[], budget: number): ChatMessage[] {
  const index = lastToolIndex(messages);
  const latest = messages[index];
  if (latest?.role !== "tool") return [...messages];
  const others = estimateHistoryTokens(messages.filter((_, position) => position !== index));
  const available = (budget - others - MESSAGE_SLACK_TOKENS) * CHARS_PER_TOKEN;
  const keepChars = Math.max(
    MIN_KEPT_OUTPUT_CHARS,
    Math.floor(available) - TRUNCATED_NOTICE.length,
  );
  if (latest.content.length <= keepChars) return [...messages];
  const content = `${latest.content.slice(0, keepChars)}${TRUNCATED_NOTICE}`;
  return messages.map((message, position) =>
    position === index ? { ...latest, content } : message,
  );
}

function lastUserIndex(messages: readonly ChatMessage[]): number {
  return messages.findLastIndex((message) => message.role === "user");
}

/**
 * Faz as mensagens de um passo caberem na janela do modelo local. Vale a cada passo, não só no
 * início do turno: dentro de um turno longo as leituras e escritas se acumulam (SPEC §7). O
 * prompt do sistema e o pedido do usuário nunca são alterados.
 */
export function fitStepMessages(messages: readonly ChatMessage[], budget: number): ChatMessage[] {
  if (estimateHistoryTokens(messages) <= budget) return [...messages];
  const [system, ...rest] = messages;
  const head = system?.role === "system" ? [system] : [];
  const body = system?.role === "system" ? rest : [...messages];
  const headTokens = estimateHistoryTokens(head);
  const fitted = fitHistoryToBudget(body, budget - headTokens);
  if (estimateHistoryTokens(fitted) + headTokens <= budget) return [...head, ...fitted];
  const compacted = compactOlderSteps(fitted, lastUserIndex(fitted) + 1);
  if (estimateHistoryTokens(compacted) + headTokens <= budget) return [...head, ...compacted];
  return [...head, ...truncateLatestOutput(compacted, budget - headTokens)];
}
