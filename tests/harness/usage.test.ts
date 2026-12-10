import { expect, test } from "bun:test";
import { createEventBus } from "../../src/events/bus.ts";
import type { SimeEvent } from "../../src/events/types.ts";
import { runTurn } from "../../src/harness/agent-loop.ts";
import { createHarness } from "../../src/harness/create-harness.ts";
import type {
  ChatMessage,
  ModelProvider,
  ProviderStreamEvent,
  ReasoningBlock,
} from "../../src/providers/types.ts";
import type { SessionStore, StoredEvent } from "../../src/sessions/types.ts";
import { createDefaultToolRegistry } from "../../src/tools/index.ts";
import { createToolRegistry } from "../../src/tools/registry.ts";
import { makeContext, makeWorkspace } from "../helpers.ts";

const REASONING: ReasoningBlock = {
  provider: "anthropic",
  block: { type: "thinking", thinking: "", signature: "sig-opaca" },
};
const remoteUsage = {
  inputTokens: 1000,
  outputTokens: 500,
  cacheWriteTokens: 2000,
  cacheReadTokens: 10_000,
};

function remoteProvider(steps: ProviderStreamEvent[][], seen: ChatMessage[][] = []): ModelProvider {
  let call = 0;
  return {
    id: "anthropic:claude-opus-5-5",
    kind: "remote",
    maxOutputTokens: 64_000,
    streamChat: async function* (request) {
      seen.push([...request.messages]);
      for (const event of steps[call++] ?? []) yield event;
    },
  };
}

const toolStep: ProviderStreamEvent[] = [
  { kind: "reasoning", block: REASONING },
  { kind: "tool_call", call: { id: "c1", name: "list_dir", input: { path: "." } } },
  { kind: "done", stopReason: "tool_use", usage: remoteUsage },
];
const endStep: ProviderStreamEvent[] = [
  { kind: "text", text: "fim" },
  { kind: "done", stopReason: "end_turn", usage: remoteUsage },
];

test("loop: raciocínio vai para a mensagem assistant, não para eventos; usa o limite do provedor", async () => {
  const seen: ChatMessage[][] = [];
  const maxTokens: number[] = [];
  const provider = remoteProvider([toolStep, endStep], seen);
  const spy: ModelProvider = {
    ...provider,
    streamChat: (request) => {
      maxTokens.push(request.maxOutputTokens);
      return provider.streamChat(request);
    },
  };
  const bus = createEventBus();
  const events: SimeEvent[] = [];
  bus.onAny((event) => events.push(event));
  const produced = await runTurn({
    provider: spy,
    registry: createToolRegistry([]),
    messages: [{ role: "user", content: "oi" }],
    toolContext: makeContext(makeWorkspace()),
    bus,
  });
  expect(produced[0]).toMatchObject({ role: "assistant", reasoning: [REASONING] });
  expect(seen[1]?.[1]).toMatchObject({ role: "assistant", reasoning: [REASONING] });
  expect(maxTokens).toEqual([64_000, 64_000]);
  expect(JSON.stringify(events)).not.toContain("sig-opaca");
  const usage = events.filter((e) => e.type === "usage.recorded");
  expect(usage).toHaveLength(2);
  expect(usage[0]).toMatchObject({
    providerId: "anthropic:claude-opus-5-5",
    ...remoteUsage,
    costUsd: (1000 * 4 + 500 * 20 + 2000 * 5 + 10_000 * 0.2) / 1_000_000,
  });
});

function memoryStore(): SessionStore & { logs: Map<string, StoredEvent[]> } {
  const logs = new Map<string, StoredEvent[]>();
  return {
    logs,
    createSession: (workspace) => {
      const id = `s${logs.size + 1}`;
      logs.set(id, []);
      return { id, workspace, createdAt: "", updatedAt: "", title: "" };
    },
    append: (id, event) =>
      void logs.get(id)?.push({ sequence: logs.get(id)?.length ?? 0, at: "", event }),
    readEvents: (id) => logs.get(id) ?? [],
    listSessions: () => [],
    close: () => {},
  };
}

test("harness soma o uso por sessão (remoto separado) e a retomada soma o log", async () => {
  const store = memoryStore();
  const harness = createHarness({
    workspace: makeWorkspace(),
    sessionStore: store,
    providers: { local: remoteProvider([endStep]), remote: remoteProvider([endStep]) },
    registry: createDefaultToolRegistry(),
    systemPrompt: "sys",
    readRoots: [],
  });
  harness.selectProvider("remote");
  await harness.sendUserMessage("oi");
  const totals = harness.getUsageTotals();
  expect(totals.remote).toMatchObject({ steps: 1, ...remoteUsage });
  expect(totals.remote.costUsd).toBeCloseTo(0.004 + 0.01 + 0.01 + 0.002, 6);
  expect(totals.local.steps).toBe(0);
  expect(store.logs.get("s1")?.some((s) => s.event.type === "usage.recorded")).toBe(true);
  harness.newSession();
  expect(harness.getUsageTotals().remote.steps).toBe(0);
  harness.resumeSession("s1");
  expect(harness.getUsageTotals().remote).toEqual(totals.remote);
});
