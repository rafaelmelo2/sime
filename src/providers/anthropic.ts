import { z } from "zod";
import { assertResponseOk, CANCELLED_EVENT, type FetchFunction, isAbortError } from "./http.ts";
import { parseSse } from "./sse.ts";
import type {
  ChatMessage,
  ChatRequest,
  ModelProvider,
  ProviderStreamEvent,
  StopReason,
  ToolSpec,
} from "./types.ts";

export type AnthropicOptions = Readonly<{ apiKey: string; model: string; fetchFn?: FetchFunction }>;

export const ANTHROPIC_MESSAGES_URL = "https://api.anthropic.com/v1/messages";
const ANTHROPIC_VERSION = "2023-06-01";

const EventSchema = z.object({
  type: z.string(),
  index: z.number().int().optional(),
  message: z
    .object({ usage: z.object({ input_tokens: z.number().default(0) }).optional() })
    .optional(),
  content_block: z
    .object({ type: z.string(), id: z.string().optional(), name: z.string().optional() })
    .optional(),
  delta: z
    .object({
      type: z.string().optional(),
      text: z.string().optional(),
      partial_json: z.string().optional(),
      stop_reason: z.string().nullish(),
    })
    .optional(),
  usage: z
    .object({ output_tokens: z.number().optional(), input_tokens: z.number().optional() })
    .optional(),
  error: z.object({ type: z.string().optional(), message: z.string().optional() }).optional(),
});

type AnthropicMessage = { role: "user" | "assistant"; content: string | Record<string, unknown>[] };

function assistantBlocks(
  message: Extract<ChatMessage, { role: "assistant" }>,
): Record<string, unknown>[] {
  const text = message.content ? [{ type: "text", text: message.content }] : [];
  const calls = message.toolCalls.map((call) => ({
    type: "tool_use",
    id: call.id,
    name: call.name,
    input: call.input ?? {},
  }));
  return [...text, ...calls];
}

function toolResultBlock(message: Extract<ChatMessage, { role: "tool" }>): Record<string, unknown> {
  return {
    type: "tool_result",
    tool_use_id: message.toolCallId,
    content: message.content,
    is_error: message.isError,
  };
}

/** Resultados de ferramenta consecutivos viram uma única mensagem user (exigência da API). */
export function toAnthropicMessages(messages: readonly ChatMessage[]): AnthropicMessage[] {
  const out: AnthropicMessage[] = [];
  for (const message of messages) {
    if (message.role === "system") continue;
    if (message.role === "user") out.push({ role: "user", content: message.content });
    else if (message.role === "assistant") {
      const blocks = assistantBlocks(message);
      if (blocks.length > 0) out.push({ role: "assistant", content: blocks });
    } else {
      const last = out.at(-1);
      if (last && last.role === "user" && Array.isArray(last.content))
        last.content.push(toolResultBlock(message));
      else out.push({ role: "user", content: [toolResultBlock(message)] });
    }
  }
  return out;
}

function toAnthropicTool(tool: ToolSpec): Record<string, unknown> {
  return { name: tool.name, description: tool.description, input_schema: tool.inputSchema };
}

function mapStopReason(reason: string | null | undefined): StopReason {
  if (reason === "tool_use") return "tool_use";
  return reason === "max_tokens" ? "max_tokens" : "end_turn";
}

function parseToolInput(raw: string): unknown {
  if (raw.trim() === "") return {};
  try {
    return JSON.parse(raw);
  } catch {
    // Entrada inválida segue como texto: a validação da ferramenta explica o erro ao modelo.
    return raw;
  }
}

type OpenBlock = { id: string; name: string; json: string };

async function* readEvents(body: ReadableStream<Uint8Array>): AsyncGenerator<ProviderStreamEvent> {
  const blocks = new Map<number, OpenBlock>();
  let stopReason: string | null | undefined;
  const usage = { inputTokens: 0, outputTokens: 0 };
  for await (const message of parseSse(body)) {
    const event = EventSchema.parse(JSON.parse(message.data));
    if (event.type === "error") {
      throw new Error(
        `Anthropic enviou erro no stream (${event.error?.type}): ${event.error?.message}`,
      );
    }
    usage.inputTokens =
      event.message?.usage?.input_tokens ?? event.usage?.input_tokens ?? usage.inputTokens;
    usage.outputTokens = event.usage?.output_tokens ?? usage.outputTokens;
    if (event.type === "message_delta") stopReason = event.delta?.stop_reason;
    const index = event.index ?? -1;
    if (event.type === "content_block_start" && event.content_block?.type === "tool_use") {
      blocks.set(index, {
        id: event.content_block.id ?? "",
        name: event.content_block.name ?? "",
        json: "",
      });
    } else if (event.type === "content_block_delta") {
      if (event.delta?.type === "text_delta" && event.delta.text)
        yield { kind: "text", text: event.delta.text };
      const block = blocks.get(index);
      if (block && event.delta?.type === "input_json_delta")
        block.json += event.delta.partial_json ?? "";
    } else if (event.type === "content_block_stop") {
      const block = blocks.get(index);
      if (block)
        yield {
          kind: "tool_call",
          call: { id: block.id, name: block.name, input: parseToolInput(block.json) },
        };
      blocks.delete(index);
    }
  }
  yield { kind: "done", stopReason: mapStopReason(stopReason), usage };
}

export function createAnthropicProvider(options: AnthropicOptions): ModelProvider {
  const fetchFn = options.fetchFn ?? fetch;

  async function* streamResponse(request: ChatRequest): AsyncGenerator<ProviderStreamEvent> {
    const system = request.messages
      .flatMap((m) => (m.role === "system" ? [m.content] : []))
      .join("\n\n");
    const body = {
      model: options.model,
      max_tokens: request.maxOutputTokens,
      stream: true,
      system: system || undefined,
      messages: toAnthropicMessages(request.messages),
      tools: request.tools.length > 0 ? request.tools.map(toAnthropicTool) : undefined,
    };
    const response = await fetchFn(ANTHROPIC_MESSAGES_URL, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-api-key": options.apiKey,
        "anthropic-version": ANTHROPIC_VERSION,
      },
      body: JSON.stringify(body),
      signal: request.signal,
    });
    await assertResponseOk(response, "Anthropic", [options.apiKey]);
    if (!response.body) throw new Error("Anthropic respondeu sem corpo de stream.");
    yield* readEvents(response.body);
  }

  return {
    id: `anthropic:${options.model}`,
    kind: "remote",
    // Abort encerra o stream com done "cancelled" (não lança), para o loop tratar como cancelamento.
    streamChat: async function* (request) {
      try {
        yield* streamResponse(request);
      } catch (error) {
        if (!isAbortError(error) && !request.signal.aborted) throw error;
        yield CANCELLED_EVENT;
      }
    },
  };
}
