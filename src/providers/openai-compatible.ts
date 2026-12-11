import { z } from "zod";
import { assertResponseOk, CANCELLED_EVENT, type FetchFunction, isAbortError } from "./http.ts";
import { LOCAL_MAX_OUTPUT_TOKENS } from "./limits.ts";
import { parseSse } from "./sse.ts";
import type {
  ChatMessage,
  ChatRequest,
  ModelProvider,
  ProviderStreamEvent,
  StopReason,
  TokenUsage,
  ToolCall,
  ToolSpec,
} from "./types.ts";

export type OpenAICompatibleOptions = Readonly<{
  id: string;
  baseUrl: string;
  model: string;
  thinking: "off" | "on";
  sampling?: SamplingParameters;
  fetchFn?: FetchFunction;
}>;

export type SamplingParameters = Readonly<{
  temperature: number;
  top_p: number;
  top_k: number;
  min_p: number;
  presence_penalty: number;
}>;

const ChunkSchema = z.object({
  choices: z
    .array(
      z.object({
        delta: z
          .object({
            content: z.string().nullish(),
            reasoning_content: z.string().nullish(),
            tool_calls: z
              .array(
                z.object({
                  index: z.number().int(),
                  id: z.string().nullish(),
                  function: z
                    .object({ name: z.string().nullish(), arguments: z.string().nullish() })
                    .nullish(),
                }),
              )
              .nullish(),
          })
          .nullish(),
        finish_reason: z.string().nullish(),
      }),
    )
    .default([]),
  /** Com `return_progress`, o llama-server conta o prefill do prompt. */
  prompt_progress: z
    .object({ total: z.number(), processed: z.number(), cache: z.number().default(0) })
    .nullish(),
  usage: z
    .object({ prompt_tokens: z.number().default(0), completion_tokens: z.number().default(0) })
    .nullish(),
});

const EMPTY_USAGE: TokenUsage = {
  inputTokens: 0,
  outputTokens: 0,
  cacheWriteTokens: 0,
  cacheReadTokens: 0,
};

type PartialCall = { id: string; name: string; args: string };

function toOpenAIMessage(message: ChatMessage): Record<string, unknown> {
  if (message.role === "tool") {
    return { role: "tool", tool_call_id: message.toolCallId, content: message.content };
  }
  // Só papel e texto: campos internos (como o contexto recuperado) não vão ao servidor.
  if (message.role !== "assistant") return { role: message.role, content: message.content };
  // Sem `reasoning` e sem `toolCalls`: campos internos que o servidor local não conhece.
  if (message.toolCalls.length === 0) return { role: "assistant", content: message.content };
  return {
    role: "assistant",
    content: message.content,
    tool_calls: message.toolCalls.map((call) => ({
      id: call.id,
      type: "function",
      function: { name: call.name, arguments: JSON.stringify(call.input ?? {}) },
    })),
  };
}

export function toOpenAITool(tool: ToolSpec): Record<string, unknown> {
  return {
    type: "function",
    function: { name: tool.name, description: tool.description, parameters: tool.inputSchema },
  };
}

/** Argumentos inválidos seguem como texto: a validação da ferramenta devolve o erro ao modelo. */
function parseArguments(raw: string): unknown {
  if (raw.trim() === "") return {};
  try {
    return JSON.parse(raw);
  } catch {
    return raw;
  }
}

function mapFinishReason(reason: string | null | undefined): StopReason {
  if (reason === "tool_calls") return "tool_use";
  return reason === "length" ? "max_tokens" : "end_turn";
}

function accumulateToolCalls(
  calls: Map<number, PartialCall>,
  deltas: NonNullable<
    NonNullable<z.infer<typeof ChunkSchema>["choices"][number]["delta"]>["tool_calls"]
  >,
): void {
  for (const delta of deltas) {
    const current = calls.get(delta.index) ?? { id: "", name: "", args: "" };
    current.id ||= delta.id ?? "";
    current.name += delta.function?.name ?? "";
    current.args += delta.function?.arguments ?? "";
    calls.set(delta.index, current);
  }
}

function finishCalls(calls: Map<number, PartialCall>): ToolCall[] {
  return [...calls.entries()]
    .sort(([a], [b]) => a - b)
    .map(([index, call]) => ({
      id: call.id || `call_${index}`,
      name: call.name,
      input: parseArguments(call.args),
    }));
}

export function createOpenAICompatibleProvider(options: OpenAICompatibleOptions): ModelProvider {
  const fetchFn = options.fetchFn ?? fetch;

  async function* streamResponse(request: ChatRequest): AsyncGenerator<ProviderStreamEvent> {
    const body = {
      model: options.model,
      messages: request.messages.map(toOpenAIMessage),
      tools: request.tools.length > 0 ? request.tools.map(toOpenAITool) : undefined,
      stream: true,
      stream_options: { include_usage: true },
      // O 4B lê o prompt a ~170 tokens/s numa GPU modesta: sem progresso, 30 s parecem travados.
      return_progress: true,
      max_tokens: request.maxOutputTokens,
      response_format: request.responseFormat && {
        type: "json_schema",
        json_schema: { ...request.responseFormat, strict: true },
      },
      chat_template_kwargs: { enable_thinking: options.thinking === "on" },
      ...options.sampling,
    };
    const response = await fetchFn(`${options.baseUrl}/v1/chat/completions`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: request.signal,
    });
    await assertResponseOk(response, `Servidor local (${options.baseUrl})`);
    if (!response.body) throw new Error("Servidor local respondeu sem corpo de stream.");
    yield* readChunks(response.body);
  }

  return {
    id: options.id,
    kind: "local",
    maxOutputTokens: LOCAL_MAX_OUTPUT_TOKENS,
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

async function* readChunks(body: ReadableStream<Uint8Array>): AsyncGenerator<ProviderStreamEvent> {
  const calls = new Map<number, PartialCall>();
  let finishReason: string | null | undefined;
  let usage: TokenUsage = { ...EMPTY_USAGE };
  for await (const message of parseSse(body)) {
    if (message.data === "[DONE]") break;
    const chunk = ChunkSchema.parse(JSON.parse(message.data));
    const choice = chunk.choices[0];
    if (chunk.prompt_progress) {
      const { total, processed, cache } = chunk.prompt_progress;
      yield { kind: "prompt_progress", processed, total: Math.max(total - cache, processed) };
    }
    // Raciocínio (só se o modelo pensar apesar de `enable_thinking`) vai para a tela, nunca para
    // o histórico: sai como `reasoning_delta`, sem bloco `reasoning`.
    if (choice?.delta?.reasoning_content) {
      yield { kind: "reasoning_delta", text: choice.delta.reasoning_content };
    }
    if (choice?.delta?.content) yield { kind: "text", text: choice.delta.content };
    if (choice?.delta?.tool_calls) accumulateToolCalls(calls, choice.delta.tool_calls);
    finishReason = choice?.finish_reason ?? finishReason;
    if (chunk.usage) {
      usage = {
        ...EMPTY_USAGE,
        inputTokens: chunk.usage.prompt_tokens,
        outputTokens: chunk.usage.completion_tokens,
      };
    }
  }
  const toolCalls = finishCalls(calls);
  for (const call of toolCalls) yield { kind: "tool_call", call };
  const stopReason = toolCalls.length > 0 ? "tool_use" : mapFinishReason(finishReason);
  yield { kind: "done", stopReason, usage };
}
