import { expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createEventBus } from "../../src/events/bus.ts";
import type { SimeEvent } from "../../src/events/types.ts";
import { runChecks } from "../../src/validation/checks-validator.ts";
import { createValidator } from "../../src/validation/create-validator.ts";
import { reviewResult } from "../../src/validation/review-validator.ts";
import { collectDiff, MAX_DIFF_CHARS } from "../../src/validation/workspace-diff.ts";
import { createFakeProvider } from "../fake-provider.ts";

const signal = new AbortController().signal;
function workspace(files: Record<string, string> = {}): string {
  const root = mkdtempSync(join(tmpdir(), "sime-val-"));
  for (const [name, content] of Object.entries(files)) writeFileSync(join(root, name), content);
  return root;
}
const scripts = { "package.json": JSON.stringify({ scripts: { check: "x" } }) };

test("runChecks: sem comando, aprovado, negado e falha", async () => {
  const never = async () => ({ ok: true, output: "" });
  expect(await runChecks({ workspaceRoot: workspace(), executeTool: never })).toMatchObject({
    passed: true,
    details: "nenhum comando de verificação detectado",
  });
  const root = workspace(scripts);
  const calls: unknown[] = [];
  const ok = await runChecks({
    workspaceRoot: root,
    executeTool: async (name, input) => {
      calls.push([name, input]);
      return { ok: true, output: "Código de saída: 0" };
    },
  });
  expect(ok.passed).toBe(true);
  expect(calls[0]).toMatchObject(["run_command", { command: "npm run check" }]);
  const denied = await runChecks({
    workspaceRoot: root,
    executeTool: async () => ({ ok: false, output: "O usuário negou a execução de run_command." }),
  });
  expect(denied.passed).toBe(false);
  expect(denied.details).toContain("negou");
  const failed = await runChecks({
    workspaceRoot: root,
    executeTool: async () => ({ ok: false, output: "Código de saída: 1\nboom" }),
  });
  expect(failed.passed).toBe(false);
});

test("reviewResult devolve o veredito", async () => {
  const { provider } = createFakeProvider(['{"approved":false,"issues":["falta teste"]}']);
  const verdict = await reviewResult({
    provider,
    task: { goal: "g" },
    output: "o",
    diff: "",
    signal,
  });
  expect(verdict).toEqual({ kind: "review", passed: false, details: "falta teste" });
});

test("collectDiff: fora de git vazio, em git mostra e corta", async () => {
  expect(await collectDiff(workspace())).toBe("");
  const root = workspace({ "a.txt": "um\n" });
  const git = (...args: string[]) =>
    Bun.spawnSync(["git", "-C", root, "-c", "user.email=t@t", "-c", "user.name=t", ...args]);
  git("init");
  git("add", "a.txt");
  git("commit", "-m", "i");
  writeFileSync(join(root, "a.txt"), "linha longa\n".repeat(3000));
  const diff = await collectDiff(root);
  expect(diff).toContain("a.txt");
  expect(diff.length).toBeLessThan(MAX_DIFF_CHARS + 50);
});

test("createValidator escolhe pelo agente e emite validation.completed", async () => {
  const events: SimeEvent[] = [];
  const bus = createEventBus();
  bus.onAny((event) => events.push(event));
  const { provider } = createFakeProvider(['{"approved":true,"issues":[]}']);
  const validate = createValidator({
    workspaceRoot: workspace(),
    provider,
    getAgent: (id) => ({ validation: id === "r" ? "review" : "none" }),
    executeTool: async () => ({ ok: true, output: "" }),
    bus,
    signal,
  });
  const task = (agent: string) => ({ id: "t", agent, goal: "g", dependsOn: [] });
  const result = { runId: "run1", agentId: "r", ok: true, output: "o", providerId: "p", steps: 1 };
  expect(await validate(task("x"), result)).toBeNull();
  expect(events).toHaveLength(0);
  expect(await validate(task("r"), result)).toMatchObject({ kind: "review", passed: true });
  expect(events[0]).toMatchObject({ type: "validation.completed", runId: "run1", passed: true });
});
