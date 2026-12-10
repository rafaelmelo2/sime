import { afterAll, expect, test } from "bun:test";
import { createAnthropicProvider, toAnthropicMessages } from "../../src/providers/anthropic.ts";
import type { ChatRequest } from "../../src/providers/types.ts";
import { collect, sseBody } from "../helpers.ts";

const KEY = "sk-ant-test-key-123456";
let received: { headers: Headers; body: Record<string, unknown> };
let fail = false;
const ev = (type: string, payload: object) =>
  `event: ${type}\ndata: ${JSON.stringify({ type, ...payload })}`;

const server = Bun.serve({
  port: 0,
  async fetch(request) {
    received = {
      headers: request.headers,
      body: (await request.json()) as Record<string, unknown>,
    };
    if (fail) return new Response(`chave inválida ${KEY}`, { status: 401 });
    return sseBody([
      ev("message_start", { message: { usage: { input_tokens: 12 } } }),
      ev("content_block_start", { index: 0, content_block: { type: "text" } }),
      ev("content_block_delta", { index: 0, delta: { type: "text_delta", text: "Oi" } }),
      ev("content_block_stop", { index: 0 }),
      ev("content_block_start", {
        index: 1,
        content_block: { type: "tool_use", id: "t1", name: "read_file" },
      }),
      ev("content_block_delta", {
        index: 1,
        delta: { type: "input_json_delta", partial_json: '{"path"' },
      }),
      ev("content_block_delta", {
        index: 1,
        delta: { type: "input_json_delta", partial_json: ':"a"}' },
      }),
      ev("content_block_stop", { index: 1 }),
      ev("message_delta", { delta: { stop_reason: "tool_use" }, usage: { output_tokens: 7 } }),
      ev("message_stop", {}),
    ]);
  },
});
afterAll(() => server.stop(true));

const fetchFn = (_url: string, init: RequestInit) =>
  fetch(`http://127.0.0.1:${server.port}/v1/messages`, init);
const provider = createAnthropicProvider({ apiKey: KEY, model: "claude-x", fetchFn });
const request: ChatRequest = {
  messages: [
    { role: "system", content: "sys" },
    { role: "user", content: "oi" },
    {
      role: "assistant",
      content: "vou ler",
      toolCalls: [
        { id: "a", name: "read_file", input: { path: "x" } },
        { id: "b", name: "list_dir", input: {} },
      ],
    },
    { role: "tool", toolCallId: "a", toolName: "read_file", content: "ok", isError: false },
    { role: "tool", toolCallId: "b", toolName: "list_dir", content: "falhou", isError: true },
  ],
  tools: [{ name: "read_file", description: "d", inputSchema: { type: "object" } }],
  maxOutputTokens: 100,
  signal: new AbortController().signal,
};

test("stream de texto e tool_use, com headers e corpo corretos", async () => {
  const events = await collect(provider.streamChat(request));
  expect(events).toEqual([
    { kind: "text", text: "Oi" },
    { kind: "tool_call", call: { id: "t1", name: "read_file", input: { path: "a" } } },
    { kind: "done", stopReason: "tool_use", usage: { inputTokens: 12, outputTokens: 7 } },
  ]);
  expect(received.headers.get("x-api-key")).toBe(KEY);
  expect(received.headers.get("anthropic-version")).toBe("2023-06-01");
  expect(received.body.system).toBe("sys");
  expect(received.body.stream).toBe(true);
});

test("tool results consecutivos viram uma mensagem user", () => {
  const messages = toAnthropicMessages(request.messages);
  expect(messages).toHaveLength(3);
  expect(messages[2]).toEqual({
    role: "user",
    content: [
      { type: "tool_result", tool_use_id: "a", content: "ok", is_error: false },
      { type: "tool_result", tool_use_id: "b", content: "falhou", is_error: true },
    ],
  });
});

test("erro HTTP nunca repete a chave", async () => {
  fail = true;
  const error = await collect(provider.streamChat(request)).catch((e: Error) => e);
  expect((error as Error).message).toContain("HTTP 401");
  expect((error as Error).message).not.toContain(KEY);
});
