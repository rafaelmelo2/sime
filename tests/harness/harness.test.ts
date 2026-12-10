import { expect, test } from "bun:test";
import type { SimeEvent } from "../../src/events/types.ts";
import { createHarness } from "../../src/harness/create-harness.ts";
import type { ModelProvider, ProviderStreamEvent } from "../../src/providers/types.ts";
import type { SessionStore, StoredEvent } from "../../src/sessions/types.ts";
import { createDefaultToolRegistry } from "../../src/tools/index.ts";
import { makeWorkspace } from "../helpers.ts";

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

const usage = { inputTokens: 1, outputTokens: 1, cacheWriteTokens: 0, cacheReadTokens: 0 };
function scripted(steps: ProviderStreamEvent[][], seen: unknown[] = []): ModelProvider {
  let call = 0;
  return {
    id: "fake",
    kind: "local",
    maxOutputTokens: 4096,
    streamChat: async function* (request) {
      seen.push(request.messages.length);
      for (const event of steps[call++] ?? []) yield event;
    },
  };
}

function setup(provider: ModelProvider) {
  const store = memoryStore();
  const harness = createHarness({
    workspace: makeWorkspace(),
    sessionStore: store,
    providers: { local: provider },
    registry: createDefaultToolRegistry(),
    systemPrompt: "sys",
    readRoots: [],
  });
  const events: SimeEvent[] = [];
  harness.bus.onAny((event) => events.push(event));
  return { harness, store, events };
}

const toolStep = (text: string, name: string, input: unknown): ProviderStreamEvent[] => [
  { kind: "text", text },
  { kind: "tool_call", call: { id: "c1", name, input } },
  { kind: "done", stopReason: "tool_use", usage },
];
const endStep: ProviderStreamEvent[] = [
  { kind: "text", text: "fim" },
  { kind: "done", stopReason: "end_turn", usage },
];

test("loop: assistant.message vem antes de tool.called, termina em end_turn e persiste", async () => {
  const { harness, store, events } = setup(
    scripted([toolStep("vou listar", "list_dir", { path: "." }), endStep]),
  );
  await harness.sendUserMessage("oi");
  const types = events.map((e) => e.type);
  expect(types.slice(0, 9)).toEqual([
    "user.message",
    "assistant.delta",
    "usage.recorded",
    "assistant.message",
    "tool.called",
    "tool.completed",
    "assistant.delta",
    "usage.recorded",
    "assistant.message",
  ]);
  const persisted = store.logs.get("s1")?.map((s) => s.event.type) ?? [];
  expect(persisted).not.toContain("assistant.delta");
  expect(persisted).toContain("tool.completed");
});

test("aprovação: write_file espera resolveApproval e cancelar nega pendentes", async () => {
  const write = toolStep("", "write_file", { path: "a.txt", content: "x" });
  const { harness, events } = setup(scripted([write, endStep]));
  const turn = harness.sendUserMessage("escreva");
  await Bun.sleep(20);
  const request = events.find((e) => e.type === "approval.requested");
  expect(request).toBeDefined();
  expect(harness.getStatus().isBusy).toBe(true);
  await harness.sendUserMessage("outra");
  expect(events.some((e) => e.type === "status")).toBe(true);
  harness.cancelTurn();
  await turn;
  expect(events.find((e) => e.type === "approval.resolved")).toMatchObject({ approved: false });
  expect(events.some((e) => e.type === "turn.cancelled")).toBe(true);
  expect(harness.getStatus().isBusy).toBe(false);
});

test("aprovado: executa e o resultado volta ao modelo", async () => {
  const seen: unknown[] = [];
  const { harness, events } = setup(
    scripted([toolStep("", "write_file", { path: "a.txt", content: "x" }), endStep], seen),
  );
  const turn = harness.sendUserMessage("escreva");
  await Bun.sleep(20);
  const request = events.find((e) => e.type === "approval.requested");
  if (request?.type === "approval.requested") harness.resolveApproval(request.approvalId, "once");
  await turn;
  expect(events.find((e) => e.type === "tool.completed")).toMatchObject({ ok: true });
  expect(seen).toEqual([2, 4]);
});

test("falha do provedor emite turn.failed e remoto ausente emite status", async () => {
  const failing: ModelProvider = {
    id: "f",
    kind: "local",
    maxOutputTokens: 4096,
    streamChat: () => ({
      [Symbol.asyncIterator]: () => ({
        next: async () => {
          throw new Error("boom");
        },
      }),
    }),
  };
  const { harness, events } = setup(failing);
  harness.selectProvider("remote");
  expect(events.at(-1)).toMatchObject({ type: "status" });
  await harness.sendUserMessage("oi");
  expect(events.at(-1)).toEqual({ type: "turn.failed", message: "boom" });
});

test("resumeSession reconstrói a conversa e segredos não vão ao log", async () => {
  const { harness, store, events } = setup(
    scripted([
      [
        { kind: "text", text: "chave sk-ant-api03-abcdefghij" },
        { kind: "done", stopReason: "end_turn", usage },
      ],
      endStep,
    ]),
  );
  await harness.sendUserMessage("oi");
  expect(JSON.stringify(store.logs.get("s1"))).not.toContain("abcdefghij");
  harness.newSession();
  harness.resumeSession("s1");
  expect(events.at(-2)).toMatchObject({ type: "session.resumed", sessionId: "s1" });
  expect(events.at(-1)).toMatchObject({
    type: "transcript.replayed",
    entries: [{ role: "user", text: "oi" }, { role: "assistant" }],
  });
  await harness.sendUserMessage("de novo");
  expect(harness.getStatus().sessionId).toBe("s1");
});
