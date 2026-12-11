import { afterAll, describe, expect, test } from "bun:test";
import { createAnthropicProvider, toAnthropicMessages } from "../../src/providers/anthropic.ts";
import type { ChatRequest, ProviderStreamEvent } from "../../src/providers/types.ts";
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
      ev("message_start", {
        message: {
          usage: {
            input_tokens: 12,
            cache_creation_input_tokens: 30,
            cache_read_input_tokens: 400,
          },
        },
      }),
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
    {
      kind: "done",
      stopReason: "tool_use",
      usage: { inputTokens: 12, outputTokens: 7, cacheWriteTokens: 30, cacheReadTokens: 400 },
    },
  ]);
  expect(received.headers.get("x-api-key")).toBe(KEY);
  expect(received.headers.get("anthropic-version")).toBe("2023-06-01");
  expect(received.body.system).toBe("sys");
  expect(received.body.stream).toBe(true);
});

test("corpo: raciocínio adaptativo com drop_block, beta, cache e effort; sem temperature nem tool_choice", async () => {
  await collect(provider.streamChat(request));
  expect(received.headers.get("anthropic-beta")).toBe("thinking-binding-controls-2026-08-01");
  expect(received.body.thinking).toEqual({
    type: "adaptive",
    block_binding: { prefix_mismatch_behavior: "drop_block" },
  });
  expect(received.body.cache_control).toEqual({ type: "ephemeral" });
  expect(received.body.output_config).toEqual({ effort: "high" });
  for (const forbidden of ["temperature", "top_p", "top_k", "tool_choice"])
    expect(received.body).not.toHaveProperty(forbidden);
  expect(JSON.stringify(received.body)).not.toContain("budget_tokens");
});

test("effort configurável e o limite de saída do provedor é 64000", async () => {
  const max = createAnthropicProvider({ apiKey: KEY, model: "claude-x", effort: "max", fetchFn });
  await collect(max.streamChat(request));
  expect(received.body.output_config).toEqual({ effort: "max" });
  expect(max.maxOutputTokens).toBe(64_000);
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

const REDACTED = { type: "redacted_thinking", data: "dados-cifrados" } as const;

function thinkingStream(): Response {
  return sseBody([
    ev("message_start", { message: { usage: { input_tokens: 5 } } }),
    ev("content_block_start", {
      index: 0,
      content_block: { type: "thinking", thinking: "", signature: "" },
    }),
    ev("content_block_delta", {
      index: 0,
      delta: { type: "thinking_delta", thinking: "pensando" },
    }),
    ev("content_block_delta", {
      index: 0,
      delta: { type: "signature_delta", signature: "assinatura-opaca" },
    }),
    ev("content_block_stop", { index: 0 }),
    ev("content_block_start", { index: 1, content_block: REDACTED }),
    ev("content_block_stop", { index: 1 }),
    ev("content_block_start", {
      index: 2,
      content_block: { type: "tool_use", id: "t9", name: "read_file" },
    }),
    ev("content_block_delta", {
      index: 2,
      delta: { type: "input_json_delta", partial_json: "{}" },
    }),
    ev("content_block_stop", { index: 2 }),
    ev("message_delta", { delta: { stop_reason: "tool_use" }, usage: { output_tokens: 3 } }),
  ]);
}

describe("raciocínio e laço de ferramentas", () => {
  const bodies: Record<string, unknown>[] = [];
  const thinkingServer = Bun.serve({
    port: 0,
    async fetch(incoming) {
      bodies.push((await incoming.json()) as Record<string, unknown>);
      return bodies.length === 1
        ? thinkingStream()
        : sseBody([
            ev("message_start", { message: { usage: { input_tokens: 1 } } }),
            ev("message_delta", {
              delta: { stop_reason: "end_turn" },
              usage: { output_tokens: 1 },
            }),
          ]);
    },
  });
  afterAll(() => thinkingServer.stop(true));
  const thinkingFetch = (_url: string, init: RequestInit) =>
    fetch(`http://127.0.0.1:${thinkingServer.port}/v1/messages`, init);
  const thinkingProvider = createAnthropicProvider({
    apiKey: KEY,
    model: "claude-x",
    fetchFn: thinkingFetch,
  });

  test("captura os blocos e a 2ª requisição os reenvia intactos antes do tool_use", async () => {
    const first = await collect(thinkingProvider.streamChat(request));
    expect(first).toContainEqual({ kind: "reasoning_delta", text: "pensando" });
    const reasoning = first.flatMap((event) => (event.kind === "reasoning" ? [event.block] : []));
    expect(reasoning).toEqual([
      {
        provider: "anthropic",
        block: { type: "thinking", thinking: "pensando", signature: "assinatura-opaca" },
      },
      { provider: "anthropic", block: REDACTED },
    ]);
    const call = first.find((event) => event.kind === "tool_call");
    if (call?.kind !== "tool_call") throw new Error("tool_call esperado");
    await collect(
      thinkingProvider.streamChat({
        ...request,
        messages: [
          { role: "user", content: "oi" },
          { role: "assistant", content: "", toolCalls: [call.call], reasoning },
          { role: "tool", toolCallId: "t9", toolName: "read_file", content: "ok", isError: false },
        ],
      }),
    );
    const messages = bodies[1]?.messages as { role: string; content: Record<string, unknown>[] }[];
    expect(messages[1]?.content).toEqual([
      { type: "thinking", thinking: "pensando", signature: "assinatura-opaca" },
      REDACTED,
      { type: "tool_use", id: "t9", name: "read_file", input: {} },
    ]);
  });
});

test("refusal vira falha do turno em pt-BR, depois de informar o uso", async () => {
  const refusalServer = Bun.serve({
    port: 0,
    fetch: () =>
      sseBody([
        ev("message_start", { message: { usage: { input_tokens: 9 } } }),
        ev("message_delta", {
          delta: {
            stop_reason: "refusal",
            stop_details: { category: "cyber", explanation: "Pedido bloqueado." },
          },
          usage: { output_tokens: 2 },
        }),
      ]),
  });
  const refusing = createAnthropicProvider({
    apiKey: KEY,
    model: "claude-x",
    fetchFn: (_url, init) => fetch(`http://127.0.0.1:${refusalServer.port}/v1/messages`, init),
  });
  const seen: ProviderStreamEvent[] = [];
  let failure: unknown;
  try {
    for await (const event of refusing.streamChat(request)) seen.push(event);
  } catch (error) {
    failure = error;
  } finally {
    refusalServer.stop(true);
  }
  expect(seen.at(-1)).toMatchObject({ kind: "done", usage: { inputTokens: 9, outputTokens: 2 } });
  expect((failure as Error).message).toContain("recusou");
  expect((failure as Error).message).toContain("cyber");
  expect((failure as Error).message).toContain("Pedido bloqueado.");
});
