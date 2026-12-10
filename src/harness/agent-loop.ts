import type { EventBus } from "../events/bus.ts";
import type {
  ChatMessage,
  ModelProvider,
  ProviderStreamEvent,
  StopReason,
  ToolCall,
} from "../providers/types.ts";
import type { ToolContext, ToolOutcome, ToolRegistry } from "../tools/types.ts";

export const MAX_STEPS = 25;
export const MAX_OUTPUT_TOKENS = 4096;
export const CANCELLED_TOOL_OUTPUT = "Cancelado pelo usuário antes de executar.";

export type RunTurnOptions = Readonly<{
  provider: ModelProvider;
  registry: ToolRegistry;
  messages: readonly ChatMessage[];
  toolContext: ToolContext;
  bus: EventBus;
  maxSteps?: number;
}>;

/** Falha no meio do turno: leva as mensagens já produzidas para o histórico não divergir do log. */
export class TurnFailedError extends Error {
  readonly newMessages: readonly ChatMessage[];

  constructor(newMessages: readonly ChatMessage[], cause: unknown) {
    super(cause instanceof Error ? cause.message : String(cause), { cause });
    this.name = "TurnFailedError";
    this.newMessages = newMessages;
  }
}

type StepResult = Readonly<{ text: string; calls: readonly ToolCall[]; stopReason: StopReason }>;

async function streamStep(
  options: RunTurnOptions,
  history: readonly ChatMessage[],
): Promise<StepResult> {
  const stream = options.provider.streamChat({
    messages: history,
    tools: options.registry.specs(),
    maxOutputTokens: MAX_OUTPUT_TOKENS,
    signal: options.toolContext.signal,
  });
  let text = "";
  const calls: ToolCall[] = [];
  let stopReason: StopReason = "end_turn";
  for await (const event of stream as AsyncIterable<ProviderStreamEvent>) {
    if (event.kind === "text") {
      text += event.text;
      options.bus.emit({ type: "assistant.delta", text: event.text });
    } else if (event.kind === "tool_call") calls.push(event.call);
    else stopReason = event.stopReason;
  }
  return { text, calls, stopReason };
}

async function executeCall(options: RunTurnOptions, call: ToolCall): Promise<ToolMessage> {
  const { bus, registry, toolContext } = options;
  bus.emit({ type: "tool.called", callId: call.id, tool: call.name, input: call.input });
  const outcome: ToolOutcome = toolContext.signal.aborted
    ? { ok: false, output: CANCELLED_TOOL_OUTPUT }
    : await registry.execute(call.name, call.input, toolContext);
  bus.emit({
    type: "tool.completed",
    callId: call.id,
    tool: call.name,
    ok: outcome.ok,
    output: outcome.output,
  });
  return {
    role: "tool",
    toolCallId: call.id,
    toolName: call.name,
    content: outcome.output,
    isError: !outcome.ok,
  };
}

type ToolMessage = Extract<ChatMessage, { role: "tool" }>;

async function executeCalls(
  options: RunTurnOptions,
  calls: readonly ToolCall[],
): Promise<ToolMessage[]> {
  const results: ToolMessage[] = [];
  for (const call of calls) results.push(await executeCall(options, call));
  return results;
}

async function runStep(options: RunTurnOptions, produced: ChatMessage[]): Promise<StepResult> {
  const step = await streamStep(options, [...options.messages, ...produced]);
  if (step.stopReason === "cancelled" || options.toolContext.signal.aborted)
    return { ...step, stopReason: "cancelled" };
  // Sempre emitido (mesmo vazio) para marcar o início do passo no log e no replay.
  options.bus.emit({ type: "assistant.message", text: step.text, providerId: options.provider.id });
  produced.push({ role: "assistant", content: step.text, toolCalls: step.calls });
  produced.push(...(await executeCalls(options, step.calls)));
  return step;
}

/** Roda passos até o modelo terminar, o limite de passos ou o cancelamento. Devolve as mensagens novas. */
export async function runTurn(options: RunTurnOptions): Promise<ChatMessage[]> {
  const maxSteps = options.maxSteps ?? MAX_STEPS;
  const produced: ChatMessage[] = [];
  try {
    for (let step = 0; step < maxSteps; step++) {
      const result = await runStep(options, produced);
      if (result.stopReason === "cancelled" || options.toolContext.signal.aborted) {
        options.bus.emit({ type: "turn.cancelled" });
        return produced;
      }
      if (result.calls.length === 0) return produced;
    }
  } catch (error) {
    throw new TurnFailedError(produced, error);
  }
  options.bus.emit({
    type: "status",
    message: `Limite de ${maxSteps} passos atingido; envie outra mensagem para continuar.`,
  });
  return produced;
}
