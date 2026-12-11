import type { EventBus } from "../events/bus.ts";
import type { TurnPhase } from "../events/types.ts";
import { estimateCostUsd } from "../providers/pricing.ts";
import type {
  ChatMessage,
  ModelProvider,
  ProviderStreamEvent,
  ReasoningBlock,
  StopReason,
  TokenUsage,
  ToolCall,
} from "../providers/types.ts";
import type { ToolContext, ToolOutcome, ToolRegistry } from "../tools/types.ts";
import { chooseStepProvider } from "./provider-for-step.ts";
import { fitStepMessages, messageBudgetFor } from "./turn-budget.ts";

export const MAX_STEPS = 25;
export const CANCELLED_TOOL_OUTPUT = "Cancelado pelo usuário antes de executar.";

export type RunTurnOptions = Readonly<{
  provider: ModelProvider;
  /** Provedor local de janela longa: assume o passo e o resto do turno se as mensagens não couberem no atual. */
  longContextProvider?: ModelProvider;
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

type StepResult = Readonly<{
  text: string;
  calls: readonly ToolCall[];
  reasoning: readonly ReasoningBlock[];
  stopReason: StopReason;
}>;

/** Passo cancelado chega com uso zerado: não vira evento. */
function recordUsage(options: RunTurnOptions, usage: TokenUsage): void {
  const { provider, bus } = options;
  const total =
    usage.inputTokens + usage.outputTokens + usage.cacheWriteTokens + usage.cacheReadTokens;
  if (total === 0) return;
  bus.emit({
    type: "usage.recorded",
    providerId: provider.id,
    ...usage,
    costUsd: estimateCostUsd(provider.kind, usage),
  });
}

async function streamStep(
  options: RunTurnOptions,
  history: readonly ChatMessage[],
): Promise<StepResult> {
  const stream = options.provider.streamChat({
    messages: history,
    tools: options.registry.specs(),
    maxOutputTokens: options.provider.maxOutputTokens,
    signal: options.toolContext.signal,
  });
  let text = "";
  const calls: ToolCall[] = [];
  // O bloco de raciocínio (com assinatura) vai só para a mensagem do histórico, nunca para o log;
  // a tela recebe o texto em `assistant.reasoning.delta`, que não persiste.
  const reasoning: ReasoningBlock[] = [];
  let stopReason: StopReason = "end_turn";
  let phase: TurnPhase = "waiting-model";
  const enter = (next: TurnPhase, message: string) => {
    if (phase === next) return;
    phase = next;
    options.bus.emit({ type: "turn.activity", phase: next, message });
  };
  options.bus.emit({
    type: "turn.activity",
    phase,
    message: `Aguardando o modelo (${options.provider.id})`,
  });
  for await (const event of stream as AsyncIterable<ProviderStreamEvent>) {
    if (event.kind === "text") {
      text += event.text;
      enter("responding", "Escrevendo a resposta");
      options.bus.emit({ type: "assistant.delta", text: event.text });
    } else if (event.kind === "reasoning_delta") {
      enter("reasoning", "Raciocinando");
      options.bus.emit({ type: "assistant.reasoning.delta", text: event.text });
    } else if (event.kind === "tool_call") calls.push(event.call);
    else if (event.kind === "reasoning") reasoning.push(event.block);
    else if (event.kind === "prompt_progress")
      reportPromptProgress(options, event, (next) => {
        phase = next;
      });
    else {
      stopReason = event.stopReason;
      recordUsage(options, event.usage);
    }
  }
  return { text, calls, reasoning, stopReason };
}

/** Progresso do prefill: cada lote lido vira uma atualização; lido tudo, volta a "aguardando". */
function reportPromptProgress(
  options: RunTurnOptions,
  progress: Extract<ProviderStreamEvent, { kind: "prompt_progress" }>,
  setPhase: (phase: TurnPhase) => void,
): void {
  const done = progress.total <= 0 || progress.processed >= progress.total;
  const percent = done ? 100 : Math.floor((progress.processed / progress.total) * 100);
  const phase: TurnPhase = done ? "waiting-model" : "reading-prompt";
  setPhase(phase);
  options.bus.emit({
    type: "turn.activity",
    phase,
    message: done ? "Gerando a resposta" : `Lendo o pedido · ${percent}%`,
  });
}

async function executeCall(options: RunTurnOptions, call: ToolCall): Promise<ToolMessage> {
  const { bus, registry, toolContext } = options;
  bus.emit({ type: "turn.activity", phase: "running-tool", message: `Executando ${call.name}` });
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

function stepMessages(options: RunTurnOptions, produced: readonly ChatMessage[]): ChatMessage[] {
  const messages = [...options.messages, ...produced];
  const budget = messageBudgetFor(options.provider, options.registry.specs());
  return budget === null ? messages : fitStepMessages(messages, budget);
}

async function runStep(options: RunTurnOptions, produced: ChatMessage[]): Promise<StepResult> {
  const step = await streamStep(options, stepMessages(options, produced));
  if (step.stopReason === "cancelled" || options.toolContext.signal.aborted)
    return { ...step, stopReason: "cancelled" };
  // Sempre emitido (mesmo vazio) para marcar o início do passo no log e no replay.
  options.bus.emit({ type: "assistant.message", text: step.text, providerId: options.provider.id });
  produced.push({
    role: "assistant",
    content: step.text,
    toolCalls: step.calls,
    ...(step.reasoning.length > 0 ? { reasoning: step.reasoning } : {}),
  });
  produced.push(...(await executeCalls(options, step.calls)));
  return step;
}

/** Troca para a janela longa quando o passo não cabe no provedor atual; vale pelo resto do turno. */
async function withStepProvider(
  options: RunTurnOptions,
  produced: readonly ChatMessage[],
): Promise<RunTurnOptions> {
  const provider = await chooseStepProvider({
    current: options.provider,
    longContextProvider: options.longContextProvider,
    messages: [...options.messages, ...produced],
    tools: options.registry.specs(),
    bus: options.bus,
  });
  return provider === options.provider ? options : { ...options, provider };
}

/** Roda passos até o modelo terminar, o limite de passos ou o cancelamento. Devolve as mensagens novas. */
export async function runTurn(options: RunTurnOptions): Promise<ChatMessage[]> {
  const maxSteps = options.maxSteps ?? MAX_STEPS;
  const produced: ChatMessage[] = [];
  let stepOptions = options;
  try {
    for (let step = 0; step < maxSteps; step++) {
      stepOptions = await withStepProvider(stepOptions, produced);
      const result = await runStep(stepOptions, produced);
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
