import { expect, test } from "bun:test";
import type { AgentRunRequest, AgentRunResult, ValidationVerdict } from "../../src/agents/types.ts";
import { createEventBus } from "../../src/events/bus.ts";
import type { SimeEvent } from "../../src/events/types.ts";
import type { EscalationTier } from "../../src/orchestrator/escalation.ts";
import { runSupervised } from "../../src/orchestrator/supervised-run.ts";

type Script = (request: AgentRunRequest, call: number) => Partial<AgentRunResult>;

function setup(script: Script, tiers: readonly EscalationTier[] = [], authorize = true) {
  const bus = createEventBus();
  const events: SimeEvent[] = [];
  bus.onAny((event) => events.push(event));
  const requests: AgentRunRequest[] = [];
  const authorizations: string[] = [];
  const runAgent = async (request: AgentRunRequest): Promise<AgentRunResult> => {
    requests.push(request);
    return {
      runId: "r",
      agentId: request.agentId,
      ok: true,
      output: `saida ${requests.length}`,
      providerId: "p",
      steps: 1,
      ...script(request, requests.length),
    };
  };
  const escalation = {
    tiers,
    bus,
    authorizeRemote: async (task: string) => {
      authorizations.push(task);
      return authorize;
    },
  };
  return { runAgent, requests, events, escalation, authorizations };
}

const base = (signal = new AbortController().signal): AgentRunRequest => ({
  agentId: "developer",
  task: "faça X",
  depth: 1,
  signal,
});
const reject = async (): Promise<ValidationVerdict> => ({
  kind: "checks",
  passed: false,
  details: "teste falhou",
});

test("passa na primeira tentativa sem escalar", async () => {
  const s = setup(() => ({}), ["remote"]);
  const outcome = await runSupervised({ ...s, request: base(), maxAttempts: 2 });
  expect(outcome).toMatchObject({ kind: "passed", attempts: 1, output: "saida 1" });
  expect(s.events).toEqual([]);
});

test("reprovação gera nova tentativa local com o motivo", async () => {
  const s = setup(() => ({}));
  let verdicts = 0;
  const validate = async () => (verdicts++ === 0 ? reject() : null);
  const outcome = await runSupervised({ ...s, validate, request: base(), maxAttempts: 2 });
  expect(outcome).toMatchObject({ kind: "passed", attempts: 2 });
  expect(s.requests[1]?.extraContext).toContain("validação (checks) reprovou: teste falhou");
  expect(s.requests.every((r) => r.providerTier === undefined)).toBe(true);
});

test("sem escalada: esgota as tentativas e falha com o motivo", async () => {
  const s = setup(() => ({ ok: false, output: "quebrou" }));
  const outcome = await runSupervised({ ...s, request: base(), maxAttempts: 2 });
  expect(outcome).toEqual({ kind: "failed", reason: "o agente falhou: quebrou", attempts: 2 });
});

test("escalada: local, strong e depois remote, com model.escalated e autorização só no remoto", async () => {
  const s = setup(
    (request) => (request.providerTier === "remote" ? {} : { ok: false, output: "x" }),
    ["strong", "remote"],
  );
  const outcome = await runSupervised({ ...s, request: base(), maxAttempts: 2 });
  expect(outcome).toMatchObject({ kind: "passed", attempts: 4 });
  expect(s.requests.map((r) => r.providerTier)).toEqual([undefined, undefined, "strong", "remote"]);
  const escalations = s.events.filter((e) => e.type === "model.escalated");
  expect(escalations).toMatchObject([
    { agentId: "developer", from: "local", to: "strong" },
    { agentId: "developer", from: "strong", to: "remote" },
  ]);
  expect(s.authorizations).toEqual(["faça X"]);
});

test("remoto não autorizado: não escala, avisa e falha", async () => {
  const s = setup(() => ({ ok: false, output: "x" }), ["remote"], false);
  const outcome = await runSupervised({ ...s, request: base(), maxAttempts: 1 });
  expect(outcome).toMatchObject({ kind: "failed", attempts: 1 });
  expect(s.requests).toHaveLength(1);
  expect(s.events.map((e) => e.type)).toEqual(["status"]);
});

test("exceção do validador vira motivo; cancelamento interrompe", async () => {
  const s = setup(() => ({}));
  const validate = async () => {
    throw new Error("checks indisponível");
  };
  const failed = await runSupervised({ ...s, validate, request: base(), maxAttempts: 2 });
  expect(failed).toMatchObject({ kind: "failed", reason: "checks indisponível", attempts: 2 });
  const controller = new AbortController();
  controller.abort();
  const cancelled = await runSupervised({ ...s, request: base(controller.signal), maxAttempts: 2 });
  expect(cancelled).toEqual({ kind: "cancelled", attempts: 0 });
});
