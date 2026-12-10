import { expect, test } from "bun:test";
import { createSupervisedAgentRunner } from "../../src/app/supervised-agent.ts";
import { createEventBus } from "../../src/events/bus.ts";
import type { SimeEvent } from "../../src/events/types.ts";
import { createEscalationResolver } from "../../src/orchestrator/escalation.ts";
import { executePlan } from "../../src/tasks/task-executor.ts";
import { agentFile, makeCatalog } from "../agents/support.ts";

const userAgents = {
  "auto.md": agentFile("auto-agent", ["read_file"], "auto").replace(
    "model: auto",
    "model: auto\nescalation: on_failure",
  ),
  "plain.md": agentFile("plain-agent", ["read_file"], "auto"),
  "local.md": agentFile("local-agent", ["read_file"], "local").replace(
    "model: local",
    "model: local\nescalation: on_failure",
  ),
};

async function setup() {
  const catalog = await makeCatalog([], userAgents);
  const bus = createEventBus();
  const events: SimeEvent[] = [];
  bus.onAny((event) => events.push(event));
  const resolver = (providers: { strong?: unknown; remote?: unknown }) =>
    createEscalationResolver({ catalog, providers, authorizeRemote: async () => true, bus });
  return { resolver, bus, events };
}

test("só agente model auto com escalation on_failure sobe; strong antes de remote", async () => {
  const { resolver } = await setup();
  const both = resolver({ strong: {}, remote: {} });
  expect(both("auto-agent").tiers).toEqual(["strong", "remote"]);
  expect(resolver({ remote: {} })("auto-agent").tiers).toEqual(["remote"]);
  expect(resolver({})("auto-agent").tiers).toEqual([]);
  expect(both("plain-agent").tiers).toEqual([]);
  expect(both("local-agent").tiers).toEqual([]);
  expect(both("fantasma").tiers).toEqual([]);
});

test("executePlan escala a tarefa reprovada para o remoto e persiste model.escalated", async () => {
  const { resolver, bus, events } = await setup();
  const tiers: (string | undefined)[] = [];
  const runAgent = async (request: { agentId: string; providerTier?: string }) => {
    tiers.push(request.providerTier);
    return {
      runId: "r",
      agentId: request.agentId,
      ok: request.providerTier === "remote",
      output: "saida",
      providerId: "p",
      steps: 1,
    };
  };
  const outcomes = await executePlan({
    plan: { summary: "s", tasks: [{ id: "a", agent: "auto-agent", goal: "g", dependsOn: [] }] },
    planId: "p",
    runAgent,
    bus,
    signal: new AbortController().signal,
    depth: 1,
    escalationFor: resolver({ remote: {} }),
  });
  expect(outcomes[0]).toMatchObject({ status: "completed", attempts: 3 });
  expect(tiers).toEqual([undefined, undefined, "remote"]);
  expect(events.find((e) => e.type === "model.escalated")).toMatchObject({
    agentId: "auto-agent",
    from: "local",
    to: "remote",
  });
});

test("delegate_task supervisionado: valida, escala e devolve o motivo em falha", async () => {
  const { resolver } = await setup();
  const tiers: (string | undefined)[] = [];
  const supervised = createSupervisedAgentRunner({
    runAgent: async (request) => {
      tiers.push(request.providerTier);
      return {
        runId: "r",
        agentId: request.agentId,
        ok: true,
        output: "feito",
        providerId: "p",
        steps: 1,
      };
    },
    createValidate: () => async () => ({ kind: "checks", passed: false, details: "lint falhou" }),
    escalationFor: resolver({ remote: {} }),
  });
  const result = await supervised({
    agentId: "auto-agent",
    task: "t",
    depth: 1,
    signal: new AbortController().signal,
  });
  expect(tiers).toEqual([undefined, undefined, "remote"]);
  expect(result.ok).toBe(false);
  expect(result.output).toContain("validação (checks) reprovou: lint falhou");
});
