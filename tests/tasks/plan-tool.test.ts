import { expect, test } from "bun:test";
import { createPlanTool } from "../../src/tools/plan-tool.ts";
import { makeContext } from "../helpers.ts";

test("run_plan planeja, executa e resume por tarefa", async () => {
  const plan = {
    summary: "faz tudo",
    tasks: [{ id: "t1", agent: "developer", goal: "g", dependsOn: [] }],
  };
  const tool = createPlanTool({
    plan: async () => plan,
    execute: async () => [{ taskId: "t1", status: "completed", output: "feito", attempts: 2 }],
  });
  const outcome = await tool.invoke({ goal: "x" }, makeContext("/tmp"));
  expect(outcome.ok).toBe(true);
  expect(outcome.output).toContain("Plano: faz tudo");
  expect(outcome.output).toContain("- t1 (developer) [completed, 2 tentativa(s)]: feito");
  expect(tool.spec.name).toBe("run_plan");
});
