import { z } from "zod";
import { parseSse } from "./sse.ts";
import type { ProviderStreamEvent, ReasoningBlock, StopReason, TokenUsage } from "./types.ts";

const UsageSchema = z.object({
  input_tokens: z.number().optional(),
  output_tokens: z.number().optional(),
  cache_creation_input_tokens: z.number().optional(),
  cache_read_input_tokens: z.number().optional(),
});

const StopDetailsSchema = z.object({
  category: z.string().nullish(),
  explanation: z.string().nullish(),
});

const EventSchema = z.object({
  type: z.string(),
  index: z.number().int().optional(),
  message: z.object({ usage: UsageSchema.optional() }).optional(),
  content_block: z
    .object({
      type: z.string(),
      id: z.string().optional(),
      name: z.string().optional(),
      thinking: z.string().optional(),
      signature: z.string().optional(),
      data: z.string().optional(),
    })
    .optional(),
  delta: z
    .object({
      type: z.string().optional(),
      text: z.string().optional(),
      partial_json: z.string().optional(),
      thinking: z.string().optional(),
      signature: z.string().optional(),
      stop_reason: z.string().nullish(),
      stop_details: StopDetailsSchema.nullish(),
    })
    .optional(),
  usage: UsageSchema.optional(),
  error: z.object({ type: z.string().optional(), message: z.string().optional() }).optional(),
});
type StreamEvent = z.infer<typeof EventSchema>;

type OpenBlock =
  | { kind: "tool"; id: string; name: string; json: string }
  | { kind: "thinking"; thinking: string; signature: string }
  | { kind: "redacted"; data: string };

type RefusalDetails = Readonly<{ category: string; explanation: string }>;

function parseToolInput(raw: string): unknown {
  if (raw.trim() === "") return {};
  try {
    return JSON.parse(raw);
  } catch {
    // Entrada inválida segue como texto: a validação da ferramenta explica o erro ao modelo.
    return raw;
  }
}

function mapStopReason(reason: string | null | undefined): StopReason {
  if (reason === "tool_use") return "tool_use";
  return reason === "max_tokens" ? "max_tokens" : "end_turn";
}

function openBlock(block: NonNullable<StreamEvent["content_block"]>): OpenBlock | null {
  if (block.type === "tool_use")
    return { kind: "tool", id: block.id ?? "", name: block.name ?? "", json: "" };
  if (block.type === "thinking")
    return { kind: "thinking", thinking: block.thinking ?? "", signature: block.signature ?? "" };
  if (block.type === "redacted_thinking") return { kind: "redacted", data: block.data ?? "" };
  return null;
}

function applyDelta(block: OpenBlock, delta: NonNullable<StreamEvent["delta"]>): void {
  if (block.kind === "tool" && delta.type === "input_json_delta")
    block.json += delta.partial_json ?? "";
  else if (block.kind === "thinking" && delta.type === "thinking_delta")
    block.thinking += delta.thinking ?? "";
  else if (block.kind === "thinking" && delta.type === "signature_delta")
    block.signature += delta.signature ?? "";
}

function closeBlock(block: OpenBlock): ProviderStreamEvent {
  if (block.kind === "tool")
    return {
      kind: "tool_call",
      call: { id: block.id, name: block.name, input: parseToolInput(block.json) },
    };
  const reasoning: ReasoningBlock =
    block.kind === "thinking"
      ? {
          provider: "anthropic",
          block: { type: "thinking", thinking: block.thinking, signature: block.signature },
        }
      : { provider: "anthropic", block: { type: "redacted_thinking", data: block.data } };
  return { kind: "reasoning", block: reasoning };
}

/** `message_start` traz a entrada e o cache; `message_delta` traz a saída. */
function mergeUsage(current: TokenUsage, event: StreamEvent): TokenUsage {
  const reported = event.message?.usage ?? event.usage;
  if (!reported) return current;
  return {
    inputTokens: reported.input_tokens ?? current.inputTokens,
    outputTokens: reported.output_tokens ?? current.outputTokens,
    cacheWriteTokens: reported.cache_creation_input_tokens ?? current.cacheWriteTokens,
    cacheReadTokens: reported.cache_read_input_tokens ?? current.cacheReadTokens,
  };
}

function refusalMessage(details: RefusalDetails | null): string {
  const category = details?.category ? ` (categoria: ${details.category})` : "";
  const explanation = details?.explanation ? ` ${details.explanation}` : "";
  return `O Claude Opus recusou-se a responder a este pedido${category}.${explanation} Reformule o pedido ou use o modelo local.`;
}

function toDetails(raw: z.infer<typeof StopDetailsSchema> | null | undefined) {
  if (!raw) return null;
  return { category: raw.category ?? "", explanation: raw.explanation ?? "" };
}

function* handleBlockEvent(
  event: StreamEvent,
  blocks: Map<number, OpenBlock>,
): Generator<ProviderStreamEvent> {
  const index = event.index ?? -1;
  if (event.type === "content_block_start" && event.content_block) {
    const block = openBlock(event.content_block);
    if (block) blocks.set(index, block);
  } else if (event.type === "content_block_delta" && event.delta) {
    if (event.delta.type === "text_delta" && event.delta.text)
      yield { kind: "text", text: event.delta.text };
    if (event.delta.type === "thinking_delta" && event.delta.thinking)
      yield { kind: "reasoning_delta", text: event.delta.thinking };
    const block = blocks.get(index);
    if (block) applyDelta(block, event.delta);
  } else if (event.type === "content_block_stop") {
    const block = blocks.get(index);
    if (block) yield closeBlock(block);
    blocks.delete(index);
  }
}

/**
 * Lê o stream da Anthropic. Em recusa (`stop_reason: refusal`), emite o `done` com o uso
 * (o custo existe mesmo assim) e então lança: o turno falha com mensagem clara.
 */
export async function* readAnthropicEvents(
  body: ReadableStream<Uint8Array>,
): AsyncGenerator<ProviderStreamEvent> {
  const blocks = new Map<number, OpenBlock>();
  let stopReason: string | null | undefined;
  let refusal: RefusalDetails | null = null;
  let usage: TokenUsage = {
    inputTokens: 0,
    outputTokens: 0,
    cacheWriteTokens: 0,
    cacheReadTokens: 0,
  };
  for await (const message of parseSse(body)) {
    const event = EventSchema.parse(JSON.parse(message.data));
    if (event.type === "error") {
      throw new Error(
        `Anthropic enviou erro no stream (${event.error?.type}): ${event.error?.message}`,
      );
    }
    usage = mergeUsage(usage, event);
    if (event.type === "message_delta") {
      stopReason = event.delta?.stop_reason;
      refusal = toDetails(event.delta?.stop_details);
    }
    yield* handleBlockEvent(event, blocks);
  }
  yield { kind: "done", stopReason: mapStopReason(stopReason), usage };
  if (stopReason === "refusal") throw new Error(refusalMessage(refusal));
}
