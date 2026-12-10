import type { RemoteEffort } from "../config/schema.ts";
import { readAnthropicEvents } from "./anthropic-stream.ts";
import { assertResponseOk, CANCELLED_EVENT, type FetchFunction, isAbortError } from "./http.ts";
import { REMOTE_MAX_OUTPUT_TOKENS } from "./limits.ts";
import type {
  ChatMessage,
  ChatRequest,
  ModelProvider,
  ProviderStreamEvent,
  ToolSpec,
} from "./types.ts";

export type AnthropicOptions = Readonly<{
  apiKey: string;
  model: string;
  /** Esforço de raciocínio; o padrão do Opus 5.5 é medium, o do sime é high (escalada de código). */
  effort?: RemoteEffort;
  fetchFn?: FetchFunction;
}>;

export const ANTHROPIC_MESSAGES_URL = "https://api.anthropic.com/v1/messages";
const ANTHROPIC_VERSION = "2023-06-01";
const ANTHROPIC_BETA = "thinking-binding-controls-2026-08-01";
const DEFAULT_EFFORT: RemoteEffort = "high";

type AnthropicMessage = { role: "user" | "assistant"; content: string | Record<string, unknown>[] };

function assistantBlocks(
  message: Extract<ChatMessage, { role: "assistant" }>,
): Record<string, unknown>[] {
  // O raciocínio volta inalterado e antes de text e tool_use, como a API o entregou.
  const reasoning = (message.reasoning ?? []).map((entry) => ({ ...entry.block }));
  const text = message.content ? [{ type: "text", text: message.content }] : [];
  const calls = message.toolCalls.map((call) => ({
    type: "tool_use",
    id: call.id,
    name: call.name,
    input: call.input ?? {},
  }));
  return [...reasoning, ...text, ...calls];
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

export function createAnthropicProvider(options: AnthropicOptions): ModelProvider {
  const fetchFn = options.fetchFn ?? fetch;

  async function* streamResponse(request: ChatRequest): AsyncGenerator<ProviderStreamEvent> {
    const system = request.messages
      .flatMap((m) => (m.role === "system" ? [m.content] : []))
      .join("\n\n");
    // Sem temperature, top_p, top_k, tool_choice nem budget_tokens: o Opus 5.5 responde 400.
    // `drop_block` descarta raciocínio de prefixo diferente (contexto recuperado e compactação mudam o prefixo).
    const body = {
      model: options.model,
      max_tokens: request.maxOutputTokens,
      stream: true,
      cache_control: { type: "ephemeral" },
      thinking: { type: "adaptive", block_binding: { prefix_mismatch_behavior: "drop_block" } },
      output_config: { effort: options.effort ?? DEFAULT_EFFORT },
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
        "anthropic-beta": ANTHROPIC_BETA,
      },
      body: JSON.stringify(body),
      signal: request.signal,
    });
    await assertResponseOk(response, "Anthropic", [options.apiKey]);
    if (!response.body) throw new Error("Anthropic respondeu sem corpo de stream.");
    yield* readAnthropicEvents(response.body);
  }

  return {
    id: `anthropic:${options.model}`,
    kind: "remote",
    maxOutputTokens: REMOTE_MAX_OUTPUT_TOKENS,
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
