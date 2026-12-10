import { expect, test } from "bun:test";
import { createEventBus } from "../../src/events/bus.ts";
import type { SimeEvent } from "../../src/events/types.ts";
import { createCloudGate } from "../../src/harness/cloud-gate.ts";
import type { PermissionDecision } from "../../src/permissions/policy.ts";
import type { ApprovalRequest } from "../../src/tools/types.ts";

function setup(
  consent: "ask" | "allow" | "deny",
  answer = true,
  policy: PermissionDecision = "ask",
) {
  const bus = createEventBus();
  const events: SimeEvent[] = [];
  bus.onAny((event) => events.push(event));
  const asked: ApprovalRequest[] = [];
  const gate = createCloudGate({
    consent,
    bus,
    permissionFor: () => policy,
    requestApproval: async (request) => {
      asked.push(request);
      return answer;
    },
  });
  return { gate, asked, events, bus };
}

test("ask: pergunta uma vez por sessão, com resumo da tarefa cortada", async () => {
  const { gate, asked } = setup("ask");
  const longTask = `corrigir ${"x".repeat(500)}`;
  expect(await gate.authorize(longTask)).toBe(true);
  expect(await gate.authorize("outra")).toBe(true);
  expect(asked).toHaveLength(1);
  expect(asked[0]?.tool).toBe("cloud");
  expect(asked[0]?.summary).toStartWith(
    "Enviar a tarefa e trechos do projeto ao Claude Opus (Anthropic) para resolver: corrigir",
  );
  expect(asked[0]?.summary.length).toBeLessThan(330);
});

test("ask: recusa vale para a sessão; nova sessão pergunta de novo", async () => {
  const { gate, asked, bus } = setup("ask", false);
  expect(await gate.authorize("t")).toBe(false);
  expect(await gate.authorize("t")).toBe(false);
  expect(asked).toHaveLength(1);
  bus.emit({ type: "session.created", sessionId: "s2", workspace: "/w" });
  await gate.authorize("t");
  expect(asked).toHaveLength(2);
});

test("allow na config ou na política dispensa a pergunta", async () => {
  const byConfig = setup("allow");
  expect(await byConfig.gate.authorize("t")).toBe(true);
  const byPolicy = setup("ask", false, "allow");
  expect(await byPolicy.gate.authorize("t")).toBe(true);
  expect(byConfig.asked.length + byPolicy.asked.length).toBe(0);
});

test("deny (config ou política) nega sem perguntar e avisa uma vez por status", async () => {
  const byConfig = setup("deny");
  expect(await byConfig.gate.authorize("t")).toBe(false);
  expect(await byConfig.gate.authorize("t")).toBe(false);
  expect(byConfig.events.filter((e) => e.type === "status")).toHaveLength(1);
  const byPolicy = setup("allow", true, "deny");
  expect(await byPolicy.gate.authorize("t")).toBe(false);
  expect(byConfig.asked.length + byPolicy.asked.length).toBe(0);
});
