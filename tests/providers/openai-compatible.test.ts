import { afterAll, beforeAll, expect, test } from "bun:test";
import { createOpenAICompatibleProvider } from "../../src/providers/openai-compatible.ts";
import type { ChatRequest } from "../../src/providers/types.ts";
import { collect, sseBody } from "../helpers.ts";

let received: Record<string, unknown> = {};
let mode: "tools" | "error" | "hang" = "tools";
const chunk = (value: unknown) => `data: ${JSON.stringify(value)}`;

const server = Bun.serve({
  port: 0,
  async fetch(request) {
    received = (await request.json()) as Record<string, unknown>;
    if (mode === "error") return new Response("modelo não carregado", { status: 503 });
    if (mode === "hang") return new Response(new ReadableStream({ start() {} }));
    return sseBody([
      chunk({ choices: [], prompt_progress: { total: 120, processed: 60, cache: 20 } }),
      chunk({ choices: [{ delta: { reasoning_content: "pensando" } }] }),
      chunk({ choices: [{ delta: { content: "Olá" } }] }),
      chunk({
        choices: [
          {
            delta: {
              tool_calls: [
                { index: 0, id: "c1", function: { name: "read_file", arguments: '{"pa' } },
              ],
            },
          },
        ],
      }),
      chunk({
        choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: 'th":"a"}' } }] } }],
      }),
      chunk({
        choices: [
          {
            delta: {
              tool_calls: [
                { index: 1, id: "c2", function: { name: "list_dir", arguments: "{oops" } },
              ],
            },
          },
        ],
      }),
      chunk({ choices: [{ delta: {}, finish_reason: "tool_calls" }] }),
      chunk({ choices: [], usage: { prompt_tokens: 10, completion_tokens: 4 } }),
      "data: [DONE]",
    ]);
  },
});
afterAll(() => server.stop(true));
beforeAll(() => {});

const provider = createOpenAICompatibleProvider({
  id: "local",
  baseUrl: `http://127.0.0.1:${server.port}`,
  model: "m",
  thinking: "off",
});
const request = (signal = new AbortController().signal): ChatRequest => ({
  messages: [
    { role: "system", content: "sys" },
    { role: "user", content: "oi" },
    {
      role: "assistant",
      content: "",
      toolCalls: [{ id: "c0", name: "list_dir", input: { path: "." } }],
    },
    { role: "tool", toolCallId: "c0", toolName: "list_dir", content: "a", isError: false },
  ],
  tools: [{ name: "read_file", description: "d", inputSchema: { type: "object" } }],
  maxOutputTokens: 100,
  signal,
});

test("acumula tool_calls, raciocínio só para a tela, progresso do prompt e mensagens", async () => {
  mode = "tools";
  const events = await collect(provider.streamChat(request()));
  expect(events).toEqual([
    // O que veio do cache não conta como leitura: 60 de 100.
    { kind: "prompt_progress", processed: 60, total: 100 },
    // Só o delta: sem bloco `reasoning`, o raciocínio nunca entra no histórico.
    { kind: "reasoning_delta", text: "pensando" },
    { kind: "text", text: "Olá" },
    { kind: "tool_call", call: { id: "c1", name: "read_file", input: { path: "a" } } },
    { kind: "tool_call", call: { id: "c2", name: "list_dir", input: "{oops" } },
    {
      kind: "done",
      stopReason: "tool_use",
      usage: { inputTokens: 10, outputTokens: 4, cacheWriteTokens: 0, cacheReadTokens: 0 },
    },
  ]);
  expect(received.stream).toBe(true);
  expect(received.chat_template_kwargs).toEqual({ enable_thinking: false });
  expect(received.stream_options).toEqual({ include_usage: true });
  expect(received.return_progress).toBe(true);
  const messages = received.messages as Record<string, unknown>[];
  expect(messages[2]).toMatchObject({
    role: "assistant",
    tool_calls: [
      { id: "c0", type: "function", function: { name: "list_dir", arguments: '{"path":"."}' } },
    ],
  });
  expect(messages[3]).toEqual({ role: "tool", tool_call_id: "c0", content: "a" });
});

test("erro HTTP traz status e trecho do corpo", async () => {
  mode = "error";
  await expect(collect(provider.streamChat(request()))).rejects.toThrow(
    /HTTP 503: modelo não carregado/,
  );
});

test("abort encerra com done cancelled", async () => {
  mode = "hang";
  const controller = new AbortController();
  setTimeout(() => controller.abort(), 50);
  const events = await collect(provider.streamChat(request(controller.signal)));
  expect(events.at(-1)).toMatchObject({ kind: "done", stopReason: "cancelled" });
});

test("responseFormat vira response_format json_schema estrito", async () => {
  mode = "tools";
  const schema = { type: "object", properties: { ok: { type: "boolean" } } };
  await collect(provider.streamChat({ ...request(), responseFormat: { name: "verdict", schema } }));
  expect(received.response_format).toEqual({
    type: "json_schema",
    json_schema: { name: "verdict", schema, strict: true },
  });
  await collect(provider.streamChat(request()));
  expect(received.response_format).toBeUndefined();
});
