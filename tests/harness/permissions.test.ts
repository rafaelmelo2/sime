import { describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createCloudGate } from "../../src/harness/cloud-gate.ts";
import { createHarness } from "../../src/harness/create-harness.ts";
import { openPolicyStore } from "../../src/permissions/policy-store.ts";
import type { ModelProvider } from "../../src/providers/types.ts";
import { createDefaultToolRegistry } from "../../src/tools/index.ts";
import { makeWorkspace } from "../helpers.ts";

const usage = { inputTokens: 1, outputTokens: 1, cacheWriteTokens: 0, cacheReadTokens: 0 };

/** A cada turno pede um write_file e, no passo seguinte, encerra. */
function writeProvider(): ModelProvider {
  let call = 0;
  return {
    id: "fake",
    kind: "local",
    maxOutputTokens: 4096,
    streamChat: async function* () {
      const isWriteStep = call++ % 2 === 0;
      if (isWriteStep) {
        const input = { path: "a.txt", content: "x" };
        yield { kind: "tool_call", call: { id: `c${call}`, name: "write_file", input } };
        yield { kind: "done", stopReason: "tool_use", usage };
      } else yield { kind: "done", stopReason: "end_turn", usage };
    },
  };
}

function setup(provider: ModelProvider = writeProvider()) {
  const workspace = makeWorkspace();
  const file = join(mkdtempSync(join(tmpdir(), "sime-perm-")), "permissions.json");
  const policy = openPolicyStore(file);
  const harness = createHarness({
    workspace,
    sessionStore: {
      createSession: (ws) => ({ id: "s", workspace: ws, createdAt: "", updatedAt: "", title: "" }),
      append: () => {},
      readEvents: () => [],
      listSessions: () => [],
      close: () => {},
    },
    providers: { local: provider },
    registry: createDefaultToolRegistry(),
    systemPrompt: "sys",
    readRoots: [],
    policy,
  });
  return { harness, policy, workspace };
}

describe("permissões do harness", () => {
  test("getPermissions mostra padrão e regra do usuário; reset volta ao padrão", () => {
    const { harness } = setup();
    const entry = () => harness.getPermissions().find((item) => item.tool === "write_file");
    expect(entry()).toMatchObject({ risk: "write", decision: "ask", isDefault: true });
    harness.setPermission("write_file", "deny");
    expect(entry()).toMatchObject({ decision: "deny", isDefault: false });
    harness.resetPermissions();
    expect(entry()?.isDefault).toBe(true);
  });

  test("ferramenta desconhecida vira status e não grava", () => {
    const { harness, policy, workspace } = setup();
    const messages: string[] = [];
    harness.bus.on("status", (event) => messages.push(event.message));
    harness.setPermission("nada", "allow");
    expect(messages[0]).toContain("desconhecida");
    expect(policy.forWorkspace(workspace)).toEqual({});
  });

  test("aprovar com always grava allow e a próxima escrita não pergunta; deny bloqueia", async () => {
    const { harness, policy, workspace } = setup(writeProvider());
    const asked: string[] = [];
    harness.bus.on("approval.requested", (event) => {
      asked.push(event.tool);
      harness.resolveApproval(event.approvalId, "always");
    });
    await harness.sendUserMessage("escreve");
    expect(asked).toEqual(["write_file"]);
    expect(policy.forWorkspace(workspace)).toEqual({ write_file: "allow" });
    await harness.sendUserMessage("de novo");
    expect(asked).toEqual(["write_file"]);
    harness.setPermission("write_file", "deny");
    const outputs: string[] = [];
    harness.bus.on("tool.completed", (event) => outputs.push(event.output));
    await harness.sendUserMessage("mais uma");
    expect(outputs[0]).toContain("bloqueada pela política");
  });

  test("nuvem: aprovar com always grava allow para a ferramenta cloud e o gate deixa de perguntar", async () => {
    const { harness, policy, workspace } = setup();
    expect(harness.getPermissions().find((item) => item.tool === "cloud")).toMatchObject({
      decision: "ask",
      isDefault: true,
    });
    const asked: string[] = [];
    harness.bus.on("approval.requested", (event) => {
      asked.push(event.tool);
      harness.resolveApproval(event.approvalId, "always");
    });
    const base = harness.toolContextBase();
    const gate = createCloudGate({
      consent: "ask",
      requestApproval: base.requestApproval,
      permissionFor: (tool, risk) => base.permissionFor?.(tool, risk) ?? "ask",
      bus: harness.bus,
    });
    expect(await gate.authorize("tarefa")).toBe(true);
    expect(policy.forWorkspace(workspace)).toEqual({ cloud: "allow" });
    harness.newSession();
    expect(await gate.authorize("tarefa")).toBe(true);
    expect(asked).toEqual(["cloud"]);
  });
});
