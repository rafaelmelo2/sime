import { expect, test } from "bun:test";
import { createPlan } from "../../src/tasks/planner.ts";
import { createFakeProvider } from "../fake-provider.ts";

const agents = [{ id: "developer", description: "implementa" }];
const run = (replies: string[]) => {
  const fake = createFakeProvider(replies);
  const promise = createPlan({
    provider: fake.provider,
    goal: "fazer x",
    overview: "",
    knownAgents: agents,
    signal: new AbortController().signal,
  });
  return { promise, requests: fake.requests };
};
const plan = (agent: string) =>
  JSON.stringify({ summary: "s", tasks: [{ id: "t1", agent, goal: "g" }] });

test("plano válido de primeira, com agentes no prompt", async () => {
  const { promise, requests } = run([plan("developer")]);
  expect((await promise).tasks[0]?.dependsOn).toEqual([]);
  expect(requests).toHaveLength(1);
  expect(requests[0]?.messages[1]?.content).toContain("- developer: implementa");
});

test("grafo inválido gera nova tentativa com o erro", async () => {
  const { promise, requests } = run([plan("ghost"), plan("developer")]);
  expect((await promise).tasks[0]?.agent).toBe("developer");
  expect(requests[1]?.messages.at(-1)?.content).toContain('agente "ghost"');
});

test("inválido de novo lança", async () => {
  await expect(run([plan("ghost")]).promise).rejects.toThrow(/ghost/);
});
