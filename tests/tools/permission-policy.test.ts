import { describe, expect, test } from "bun:test";
import { z } from "zod";
import type { PermissionDecision } from "../../src/permissions/policy.ts";
import { createToolRegistry, defineTool } from "../../src/tools/registry.ts";
import type { ToolRisk } from "../../src/tools/types.ts";
import { makeContext, makeWorkspace } from "../helpers.ts";

function registryWith(risk: ToolRisk) {
  const runs: string[] = [];
  const tool = defineTool({
    name: "probe",
    description: "teste",
    risk,
    inputSchema: z.object({}),
    describeCall: () => "probe",
    run: async () => {
      runs.push("ran");
      return { ok: true, output: "feito" };
    },
  });
  return { registry: createToolRegistry([tool]), runs };
}

function contextWith(decision: PermissionDecision | undefined, approvals: string[]) {
  return {
    ...makeContext(makeWorkspace()),
    requestApproval: async () => {
      approvals.push("asked");
      return true;
    },
    ...(decision ? { permissionFor: () => decision } : {}),
  };
}

describe("política de permissões no registry", () => {
  test("deny bloqueia sem perguntar e sem executar, mesmo em leitura", async () => {
    const approvals: string[] = [];
    const { registry, runs } = registryWith("read");
    const outcome = await registry.execute("probe", {}, contextWith("deny", approvals));
    expect(outcome.ok).toBe(false);
    expect(outcome.output).toContain("/permissions");
    expect(runs).toEqual([]);
    expect(approvals).toEqual([]);
  });

  test("allow em escrita executa sem perguntar", async () => {
    const approvals: string[] = [];
    const { registry, runs } = registryWith("write");
    expect((await registry.execute("probe", {}, contextWith("allow", approvals))).ok).toBe(true);
    expect(runs).toEqual(["ran"]);
    expect(approvals).toEqual([]);
  });

  test("ask em leitura pede aprovação", async () => {
    const approvals: string[] = [];
    const { registry } = registryWith("read");
    await registry.execute("probe", {}, contextWith("ask", approvals));
    expect(approvals).toEqual(["asked"]);
  });

  test("sem permissionFor vale o padrão: execute pergunta, read não", async () => {
    const asked: string[] = [];
    await registryWith("execute").registry.execute("probe", {}, contextWith(undefined, asked));
    await registryWith("read").registry.execute("probe", {}, contextWith(undefined, asked));
    expect(asked).toEqual(["asked"]);
  });

  test("risks lista ferramenta e risco sem alterar specs", () => {
    const { registry } = registryWith("write");
    expect(registry.risks()).toEqual([{ tool: "probe", risk: "write" }]);
    expect(registry.specs()[0]).not.toHaveProperty("risk");
  });
});
