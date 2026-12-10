import { expect, test } from "bun:test";
import type { SimeEvent } from "../../src/events/types.ts";
import { INTERRUPTED_TOOL_OUTPUT, rebuildMessages } from "../../src/sessions/replay.ts";

const stored = (events: SimeEvent[]) =>
  events.map((event, sequence) => ({ sequence, at: "", event }));

test("agrupa chamadas do passo mesmo com resultados intercalados", () => {
  const messages = rebuildMessages(
    stored([
      { type: "user.message", text: "oi" },
      { type: "assistant.message", text: "vou ver", providerId: "p" },
      { type: "tool.called", callId: "1", tool: "a", input: { x: 1 } },
      { type: "tool.completed", callId: "1", tool: "a", ok: true, output: "r1" },
      { type: "tool.called", callId: "2", tool: "b", input: {} },
      { type: "tool.completed", callId: "2", tool: "b", ok: false, output: "r2" },
      { type: "assistant.message", text: "pronto", providerId: "p" },
    ]),
  );
  expect(messages).toEqual([
    { role: "user", content: "oi" },
    {
      role: "assistant",
      content: "vou ver",
      toolCalls: [
        { id: "1", name: "a", input: { x: 1 } },
        { id: "2", name: "b", input: {} },
      ],
    },
    { role: "tool", toolCallId: "1", toolName: "a", content: "r1", isError: false },
    { role: "tool", toolCallId: "2", toolName: "b", content: "r2", isError: true },
    { role: "assistant", content: "pronto", toolCalls: [] },
  ]);
});

test("chamada sem resultado ganha resultado de erro", () => {
  const messages = rebuildMessages(
    stored([
      { type: "user.message", text: "oi" },
      { type: "assistant.message", text: "", providerId: "p" },
      { type: "tool.called", callId: "1", tool: "a", input: {} },
      { type: "turn.failed", message: "caiu" },
    ]),
  );
  expect(messages.at(-1)).toEqual({
    role: "tool",
    toolCallId: "1",
    toolName: "a",
    content: INTERRUPTED_TOOL_OUTPUT,
    isError: true,
  });
});

test("chamadas de subagente (agentRunId) ficam fora da conversa do orquestrador", () => {
  const messages = rebuildMessages(
    stored([
      { type: "user.message", text: "oi" },
      { type: "assistant.message", text: "delegando", providerId: "p" },
      { type: "tool.called", callId: "d1", tool: "delegate", input: {} },
      { type: "tool.called", callId: "s1", tool: "read_file", input: {}, agentRunId: "r1" },
      {
        type: "tool.completed",
        callId: "s1",
        tool: "read_file",
        ok: true,
        output: "x",
        agentRunId: "r1",
      },
      { type: "tool.called", callId: "s2", tool: "read_file", input: {}, agentRunId: "r1" },
      { type: "tool.completed", callId: "d1", tool: "delegate", ok: true, output: "ok" },
    ]),
  );
  expect(messages).toEqual([
    { role: "user", content: "oi" },
    {
      role: "assistant",
      content: "delegando",
      toolCalls: [{ id: "d1", name: "delegate", input: {} }],
    },
    { role: "tool", toolCallId: "d1", toolName: "delegate", content: "ok", isError: false },
  ]);
});

test("usage.recorded e model.escalated não viram mensagens", () => {
  const messages = rebuildMessages(
    stored([
      { type: "user.message", text: "oi" },
      {
        type: "usage.recorded",
        providerId: "anthropic:claude-opus-5-5",
        inputTokens: 1,
        outputTokens: 1,
        cacheWriteTokens: 0,
        cacheReadTokens: 0,
        costUsd: 0.1,
      },
      { type: "model.escalated", agentId: "developer", from: "local", to: "remote", reason: "r" },
      { type: "assistant.message", text: "ok", providerId: "p" },
    ]),
  );
  expect(messages).toEqual([
    { role: "user", content: "oi" },
    { role: "assistant", content: "ok", toolCalls: [] },
  ]);
});
