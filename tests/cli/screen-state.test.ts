import { expect, test } from "bun:test";
import { createScreenState, reduceScreen, type ScreenState } from "../../src/cli/screen-state.ts";
import type { SimeEvent } from "../../src/events/types.ts";

function run(events: SimeEvent[]): ScreenState {
  return events.reduce(
    (state, event) => reduceScreen(state, { kind: "event", event }),
    createScreenState(),
  );
}

const texts = (state: ScreenState) =>
  state.history.map((item) => {
    if (item.kind === "tool") return `tool:${item.tool}:${item.isNested}`;
    return "text" in item ? item.text : item.kind;
  });

test("agent.started e agent.completed viram linhas curtas", () => {
  const state = run([
    {
      type: "agent.started",
      runId: "r",
      agentId: "explorer",
      task: "x".repeat(200),
      depth: 1,
      providerId: "p",
    },
    { type: "agent.completed", runId: "r", agentId: "explorer", ok: true, summary: "" },
    { type: "agent.completed", runId: "r2", agentId: "coder", ok: false, summary: "sem acesso" },
  ]);
  const [started, ok, failed] = texts(state);
  expect(started?.startsWith("→ explorer: ")).toBe(true);
  expect(started?.length).toBeLessThan(100);
  expect(ok).toBe("✓ explorer concluiu");
  expect(failed).toBe("✗ coder falhou: sem acesso");
});

test("plano ao vivo atualiza tarefas e vai ao histórico quando termina", () => {
  const tasks = [
    { id: "t1", agent: "explorer", goal: "ler", dependsOn: [] },
    { id: "t2", agent: "coder", goal: "editar", dependsOn: ["t1"] },
  ];
  let state = run([{ type: "plan.created", planId: "p", summary: "resumo", tasks }]);
  expect(state.plan?.tasks.map((task) => task.status)).toEqual(["pending", "pending"]);
  state = run([
    { type: "plan.created", planId: "p", summary: "resumo", tasks },
    { type: "task.completed", planId: "p", taskId: "t1", attempts: 1, summary: "" },
  ]);
  expect(state.plan?.tasks.map((task) => task.status)).toEqual(["completed", "pending"]);
  state = run([
    { type: "plan.created", planId: "p", summary: "resumo", tasks },
    { type: "task.failed", planId: "p", taskId: "t1", attempts: 2, reason: "erro" },
    { type: "task.failed", planId: "p", taskId: "t2", attempts: 0, reason: "dependência" },
  ]);
  expect(state.plan).toBeNull();
  expect(texts(state)[0]).toBe("Plano: resumo\n  1. ✗ explorer: ler\n  2. ↷ coder: editar");
});

test("validation.completed mostra tipo, resultado e detalhes cortados", () => {
  const state = run([
    {
      type: "validation.completed",
      runId: "r",
      kind: "checks",
      passed: false,
      details: "y".repeat(500),
    },
    { type: "validation.completed", runId: "r", kind: "review", passed: true, details: "ok" },
  ]);
  const [failed, passed] = texts(state);
  expect(failed?.startsWith("validação (checks): reprovou: ")).toBe(true);
  expect(failed?.length).toBeLessThan(200);
  expect(passed).toBe("validação (review): passou: ok");
});

test("chamada de ferramenta de subagente é marcada como recuada", () => {
  const state = run([
    { type: "tool.called", callId: "1", tool: "read_file", input: {}, agentRunId: "r" },
    {
      type: "tool.completed",
      callId: "1",
      tool: "read_file",
      ok: true,
      output: "",
      agentRunId: "r",
    },
    { type: "tool.called", callId: "2", tool: "delegate", input: {} },
    { type: "tool.completed", callId: "2", tool: "delegate", ok: true, output: "" },
  ]);
  expect(texts(state)).toEqual(["tool:read_file:true", "tool:delegate:false"]);
});
