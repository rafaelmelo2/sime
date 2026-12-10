import { expect, test } from "bun:test";
import { createEventBus } from "../../src/events/bus.ts";
import type { SimeEvent } from "../../src/events/types.ts";
import { runTurn } from "../../src/harness/agent-loop.ts";
import { LONG_CONTEXT_STATUS } from "../../src/harness/provider-for-step.ts";
import type { ChatMessage, ModelProvider } from "../../src/providers/types.ts";
import { createDefaultToolRegistry } from "../../src/tools/index.ts";
import { makeContext, makeWorkspace } from "../helpers.ts";

const usage = { inputTokens: 1, outputTokens: 1, cacheWriteTokens: 0, cacheReadTokens: 0 };

function provider(id: string, contextTokens: number, unavailable: string | null = null) {
  const used: number[] = [];
  const fake: ModelProvider = {
    id,
    kind: "local",
    maxOutputTokens: 100,
    contextTokens,
    unavailableReason: async () => unavailable,
    streamChat: async function* (request) {
      used.push(request.messages.length);
      yield { kind: "text", text: "ok" };
      yield { kind: "done", stopReason: "end_turn", usage };
    },
  };
  return { fake, used };
}

async function run(messages: ChatMessage[], local: ModelProvider, long: ModelProvider) {
  const bus = createEventBus();
  const events: SimeEvent[] = [];
  bus.onAny((event) => events.push(event));
  await runTurn({
    provider: local,
    longContextProvider: long,
    registry: createDefaultToolRegistry(),
    messages,
    toolContext: makeContext(makeWorkspace()),
    bus,
  });
  return events;
}

const hugeUser = (chars: number): ChatMessage[] => [{ role: "user", content: "x".repeat(chars) }];

test("mensagens que não cabem no local passam para a janela longa e avisam", async () => {
  const local = provider("local:a", 8192);
  const long = provider("long:a", 65_536);
  const events = await run(hugeUser(60_000), local.fake, long.fake);
  expect(local.used).toEqual([]);
  expect(long.used).toEqual([1]);
  expect(events).toContainEqual({ type: "status", message: LONG_CONTEXT_STATUS });
  expect(events.find((e) => e.type === "assistant.message")).toMatchObject({
    providerId: "long:a",
  });
});

test("mensagens que cabem mantêm o local", async () => {
  const local = provider("local:a", 8192);
  const long = provider("long:a", 65_536);
  const events = await run(hugeUser(400), local.fake, long.fake);
  expect(local.used).toEqual([1]);
  expect(long.used).toEqual([]);
  expect(events.some((e) => e.type === "status")).toBe(false);
});

test("longo indisponível (RAM) fica no local e avisa o motivo", async () => {
  const local = provider("local:a", 8192);
  const long = provider("long:a", 65_536, "RAM livre insuficiente");
  const events = await run(hugeUser(60_000), local.fake, long.fake);
  expect(long.used).toEqual([]);
  expect(local.used).toEqual([1]);
  expect(events).toContainEqual({ type: "status", message: "RAM livre insuficiente" });
});
