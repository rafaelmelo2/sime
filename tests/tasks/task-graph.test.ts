import { expect, test } from "bun:test";
import type { TaskPlan } from "../../src/agents/types.ts";
import { topologicalOrder, validatePlan } from "../../src/tasks/task-graph.ts";

const task = (id: string, dependsOn: string[] = [], agent = "developer") => ({
  id,
  agent,
  goal: `g${id}`,
  dependsOn,
});
const plan = (...tasks: ReturnType<typeof task>[]): TaskPlan => ({ summary: "s", tasks });
const AGENTS = ["developer", "tester"];

test("plano válido passa", () => {
  expect(() => validatePlan(plan(task("a"), task("b", ["a"])), AGENTS)).not.toThrow();
});

test("erros dizem a tarefa e o motivo", () => {
  expect(() => validatePlan(plan(task("a"), task("a")), AGENTS)).toThrow(/"a" repetido/);
  expect(() => validatePlan(plan(task("a", ["z"])), AGENTS)).toThrow(/"a" depende de "z"/);
  expect(() => validatePlan(plan(task("a", ["a"])), AGENTS)).toThrow(/dela mesma/);
  expect(() => validatePlan(plan(task("a", [], "ghost")), AGENTS)).toThrow(
    /"a" usa o agente "ghost"/,
  );
  expect(() => validatePlan(plan(task("a", ["b"]), task("b", ["a"])), AGENTS)).toThrow(
    /ciclo.*a, b/,
  );
});

test("ordem topológica é estável", () => {
  const ordered = topologicalOrder(plan(task("a", ["c"]), task("b"), task("c")));
  expect(ordered.map((t) => t.id)).toEqual(["b", "c", "a"]);
  const free = topologicalOrder(plan(task("x"), task("y"), task("z")));
  expect(free.map((t) => t.id)).toEqual(["x", "y", "z"]);
});
