import { expect, test } from "bun:test";
import type { SimeEvent } from "../../src/events/types.ts";
import { createHarness, type ModelLifecycle } from "../../src/harness/create-harness.ts";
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

function setup(provider: ModelProvider, modelLifecycle?: ModelLifecycle) {
  const store = memoryStore();
  const harness = createHarness({
    workspace: makeWorkspace(),
    sessionStore: store,
    providers: { local: provider },
    registry: createDefaultToolRegistry(),
    systemPrompt: "sys",
    readRoots: [],
    ...(modelLifecycle ? { modelLifecycle } : {}),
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
  const types = events.map((e) => e.type).filter((type) => type !== "turn.activity");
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

test("aprovação humana devolve a vez na fila do modelo local e volta depois", async () => {
  const log: string[] = [];
  const lifecycle: ModelLifecycle = {
    beginTurn: async () => {
      log.push("entra");
      return () => log.push("sai");
    },
    pauseTurn: () => {
      log.push("devolve");
      return async () => {
        log.push("volta");
      };
    },
    notifyActivity: () => log.push("digitou"),
  };
  const { harness, events } = setup(
    scripted([toolStep("", "write_file", { path: "a.txt", content: "x" }), endStep]),
    lifecycle,
  );
  harness.notifyUserActivity();
  const turn = harness.sendUserMessage("escreva");
  await Bun.sleep(20);
  expect(log).toEqual(["digitou", "entra", "devolve"]);
  const request = events.find((e) => e.type === "approval.requested");
  if (request?.type === "approval.requested") harness.resolveApproval(request.approvalId, "once");
  await turn;
  expect(log).toEqual(["digitou", "entra", "devolve", "volta", "sai"]);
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
  expect(events.at(-2)).toEqual({ type: "turn.failed", message: "boom" });
  expect(events.at(-1)).toEqual({ type: "turn.activity", phase: "idle", message: "Pronto" });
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

test("raciocínio e andamento vão para a tela, mas não para o log da sessão", async () => {
  const { harness, store, events } = setup(
    scripted([
      [
        { kind: "reasoning_delta", text: "pensando" },
        { kind: "text", text: "oi" },
        { kind: "done", stopReason: "end_turn", usage },
      ],
    ]),
  );
  await harness.sendUserMessage("oi");
  const screen = events.filter(
    (e) => e.type === "turn.activity" || e.type === "assistant.reasoning.delta",
  );
  expect(screen).toEqual([
    { type: "turn.activity", phase: "waiting-model", message: "Aguardando o modelo (fake)" },
    { type: "turn.activity", phase: "reasoning", message: "Raciocinando" },
    { type: "assistant.reasoning.delta", text: "pensando" },
    { type: "turn.activity", phase: "responding", message: "Escrevendo a resposta" },
    { type: "turn.activity", phase: "idle", message: "Pronto" },
  ]);
  const logged = [...store.logs.values()].flat().map((stored) => stored.event.type);
  expect(logged).not.toContain("assistant.reasoning.delta");
  expect(logged).not.toContain("turn.activity");
});
