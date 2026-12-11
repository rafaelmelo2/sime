import { describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type CheckInput, runChecks } from "../../src/bench/checks.ts";
import { CheckSchema } from "../../src/bench/task-schema.ts";
import { makeWorkspace } from "../helpers.ts";

function setup(answer = ""): CheckInput {
  const root = makeWorkspace();
  const input = {
    workspace: join(root, "copy"),
    fixtureDir: join(root, "fixture"),
    tasksDir: join(root, "tasks"),
    answer,
  };
  for (const dir of [input.workspace, input.fixtureDir, input.tasksDir]) mkdirSync(dir);
  return input;
}

const check = (raw: unknown) => CheckSchema.parse(raw);

describe("runChecks", () => {
  test("answer-matches e answer-order", async () => {
    const input = setup("Primeiro reserveStock, depois computeTotal e por fim formatReceipt.");
    const results = await runChecks(
      [
        check({ kind: "answer-matches", pattern: "RESERVESTOCK" }),
        check({
          kind: "answer-order",
          patterns: ["reserveStock", "computeTotal", "formatReceipt"],
        }),
        check({ kind: "answer-order", patterns: ["formatReceipt", "reserveStock"] }),
      ],
      input,
    );
    expect(results.map((result) => result.passed)).toEqual([true, true, false]);
    expect(results[2]?.detail).toContain("fora de ordem");
  });

  test("arquivos: contém, não contém, inalterado e busca em toda a cópia", async () => {
    const input = setup();
    writeFileSync(join(input.fixtureDir, "a.ts"), "export const A = 1;\n");
    writeFileSync(join(input.workspace, "a.ts"), "export const A = 2;\n");
    writeFileSync(join(input.fixtureDir, "b.ts"), "same\n");
    writeFileSync(join(input.workspace, "b.ts"), "same\n");
    mkdirSync(join(input.workspace, ".git"));
    writeFileSync(join(input.workspace, ".git", "log"), "oldName\n");
    const results = await runChecks(
      [
        check({ kind: "file-matches", path: "a.ts", pattern: "^export const A = 2;$" }),
        check({ kind: "file-not-matches", path: "a.ts", pattern: "A = 1" }),
        check({ kind: "file-unchanged", path: "a.ts" }),
        check({ kind: "file-unchanged", path: "b.ts" }),
        check({ kind: "no-match-in-files", pattern: "oldName" }),
        check({ kind: "no-match-in-files", pattern: "same" }),
        check({ kind: "file-matches", path: "sumiu.ts", pattern: "x" }),
      ],
      input,
    );
    expect(results.map((result) => result.passed)).toEqual([
      true,
      true,
      false,
      true,
      true,
      false,
      false,
    ]);
    expect(results[5]?.detail).toContain("b.ts");
  });

  test("command injeta arquivos, roda na cópia e compara o código de saída", async () => {
    const input = setup();
    writeFileSync(join(input.tasksDir, "hidden.txt"), "escondido\n");
    const results = await runChecks(
      [
        check({
          kind: "command",
          run: "grep -q escondido sub/hidden.txt",
          inject: { "sub/hidden.txt": "hidden.txt" },
        }),
        check({ kind: "command", run: "echo falhou; exit 3" }),
        check({ kind: "command", run: "exit 3", expectExit: 3 }),
      ],
      input,
    );
    expect(results.map((result) => result.passed)).toEqual([true, false, true]);
    expect(results[1]?.detail).toContain("saiu com 3 (esperado 0): falhou");
  });

  test("command com tempo esgotado reprova", async () => {
    const input = setup();
    const [result] = await runChecks(
      [check({ kind: "command", run: "sleep 5", timeoutSeconds: 1 })],
      input,
    );
    expect(result?.passed).toBe(false);
  });
});
