import { expect, test } from "bun:test";
import type { AgentRunRequest, AgentRunResult, TaskPlan } from "../../src/agents/types.ts";
import { createEventBus } from "../../src/events/bus.ts";
import type { SimeEvent } from "../../src/events/types.ts";
import { executePlan } from "../../src/tasks/task-executor.ts";

const plan: TaskPlan = {
  summary: "s",
  tasks: [
    { id: "a", agent: "developer", goal: "ga", dependsOn: [] },
    { id: "b", agent: "tester", goal: "gb", dependsOn: ["a"] },
    { id: "c", agent: "tester", goal: "gc", dependsOn: ["b"] },
  ],
};

function setup(behavior: (request: AgentRunRequest, call: number) => Partial<AgentRunResult>) {
  const events: SimeEvent[] = [];
  const bus = createEventBus();
  bus.onAny((event) => events.push(event));
  const requests: AgentRunRequest[] = [];
  const runAgent = async (request: AgentRunRequest): Promise<AgentRunResult> => {
    requests.push(request);
    return {
      runId: `r${requests.length}`,
      agentId: request.agentId,
      ok: true,
      output: `out:${request.task}`,
      providerId: "p",
      steps: 1,
      ...behavior(request, requests.length),
    };
  };
  return { events, bus, requests, runAgent };
}

const base = { planId: "p1", depth: 1 };

test("executa em ordem, passa resultado das dependências e emite eventos", async () => {
  const s = setup(() => ({}));
  const outcomes = await executePlan({
    ...base,
    plan,
    runAgent: s.runAgent,
    bus: s.bus,
    signal: new AbortController().signal,
  });
  expect(outcomes.map((o) => o.status)).toEqual(["completed", "completed", "completed"]);
  expect(s.requests[1]?.extraContext).toContain("Resultado da tarefa a:\nout:ga");
  expect(s.requests[0]?.extraContext).toBeUndefined();
  const types = s.events.map((e) => e.type);
  expect(types.filter((t) => t === "plan.created")).toHaveLength(1);
  expect(types.filter((t) => t === "task.created")).toHaveLength(3);
  expect(types.filter((t) => t === "task.completed")).toHaveLength(3);
});

test("falha e nova tentativa com o motivo; depois dependentes ficam skipped", async () => {
  const s = setup((request) => (request.task === "gb" ? { ok: false, output: "quebrou" } : {}));
  const outcomes = await executePlan({
    ...base,
    plan,
    runAgent: s.runAgent,
    bus: s.bus,
    signal: new AbortController().signal,
  });
  expect(outcomes.map((o) => [o.status, o.attempts])).toEqual([
    ["completed", 1],
    ["failed", 2],
    ["skipped", 0],
  ]);
  const retry = s.requests.filter((r) => r.task === "gb")[1];
  expect(retry?.extraContext).toContain("quebrou");
  expect(outcomes[2]?.output).toBe("dependência b falhou");
  expect(s.events.filter((e) => e.type === "task.failed")).toHaveLength(2);
});

test("validação reprovada força nova tentativa", async () => {
  const s = setup(() => ({}));
  let calls = 0;
  const outcomes = await executePlan({
    ...base,
    plan: { summary: "s", tasks: [plan.tasks[0] as TaskPlan["tasks"][number]] },
    runAgent: s.runAgent,
    validate: async () => ({ kind: "checks", passed: ++calls > 1, details: "teste falhou" }),
    bus: s.bus,
    signal: new AbortController().signal,
  });
  expect(outcomes[0]).toMatchObject({ status: "completed", attempts: 2 });
  expect(s.requests[1]?.extraContext).toContain("teste falhou");
});

test("cancelamento marca o restante como skipped", async () => {
  const controller = new AbortController();
  const s = setup(() => {
    controller.abort();
    return {};
  });
  const outcomes = await executePlan({
    ...base,
    plan,
    runAgent: s.runAgent,
    bus: s.bus,
    signal: controller.signal,
  });
  expect(outcomes.map((o) => o.status)).toEqual(["completed", "skipped", "skipped"]);
  expect(s.requests).toHaveLength(1);
});

test("dossiê do turno vai em todas as tarefas, antes do resultado das dependências", async () => {
  const s = setup(() => ({}));
  await executePlan({
    ...base,
    plan,
    runAgent: s.runAgent,
    bus: s.bus,
    signal: new AbortController().signal,
    sharedContext: "DOSSIÊ",
  });
  expect(s.requests.map((request) => request.extraContext?.split("\n\n")[0])).toEqual([
    "DOSSIÊ",
    "DOSSIÊ",
    "DOSSIÊ",
  ]);
  expect(s.requests[1]?.extraContext).toContain("Resultado da tarefa a");
});
