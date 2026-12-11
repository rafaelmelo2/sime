import { afterAll, expect, test } from "bun:test";
import { createManagedProvider } from "../../src/models/managed-provider.ts";
import type { ModelManager, ModelSlot } from "../../src/models/model-manager.ts";
import type { ChatRequest } from "../../src/providers/types.ts";
import { collect, sseBody } from "../helpers.ts";

const models: string[] = [];
const server = Bun.serve({
  port: 0,
  async fetch(request) {
    const body = (await request.json()) as { model: string };
    models.push(body.model);
    return sseBody([
      `data: ${JSON.stringify({ choices: [{ delta: { content: "ok" } }] })}`,
      `data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: "stop" }] })}`,
    ]);
  },
});
afterAll(() => server.stop(true));

function fakeManager(acquired: string[], turns: { count: number }): ModelManager {
  return {
    acquire: async (slot: ModelSlot) => {
      acquired.push(slot);
      return { baseUrl: `http://127.0.0.1:${server.port}`, modelId: "m" };
    },
    modelIdOf: () => "Qwen-X",
    contextTokensOf: () => 16384,
    hasSlot: () => true,
    unavailableReason: async () => null,
    beginTurn: async () => {
      turns.count++;
      return () => {
        turns.count--;
      };
    },
    pauseTurn: () => async () => {},
    holdTurn: () => () => {},
    notifyActivity: () => {},
    tick: async () => {},
    release: async () => {},
    detach: () => {},
    setConversation: () => {},
    prepareSlot: async () => {},
  };
}

const request = (signal = new AbortController().signal): ChatRequest => ({
  messages: [{ role: "user", content: "oi" }],
  tools: [],
  maxOutputTokens: 16,
  signal,
});

test("id e slot: local para primary, strong para strong", () => {
  const manager = fakeManager([], { count: 0 });
  expect(createManagedProvider({ manager, slot: "primary" }).id).toBe("local:Qwen-X");
  expect(createManagedProvider({ manager, slot: "strong" }).id).toBe("strong:Qwen-X");
});

test("streamChat entra na fila, adquire o slot, delega ao servidor e sai da fila", async () => {
  const acquired: string[] = [];
  const turns = { count: 0 };
  const provider = createManagedProvider({ manager: fakeManager(acquired, turns), slot: "strong" });
  const events = await collect(provider.streamChat(request()));
  expect(acquired).toEqual(["strong"]);
  expect(events.some((event) => event.kind === "text" && event.text === "ok")).toBe(true);
  expect(turns.count).toBe(0);
  expect(models.at(-1)).toBe("Qwen-X");
});

test("cancelado durante a subida do modelo, devolve cancelled sem chamar o servidor", async () => {
  const controller = new AbortController();
  const before = models.length;
  const manager = fakeManager([], { count: 0 });
  const slow: ModelManager = {
    ...manager,
    acquire: async (slot) => {
      controller.abort();
      return manager.acquire(slot);
    },
  };
  const provider = createManagedProvider({ manager: slow, slot: "primary" });
  const events = await collect(provider.streamChat(request(controller.signal)));
  expect(events).toMatchObject([{ kind: "done", stopReason: "cancelled" }]);
  expect(models.length).toBe(before);
});
