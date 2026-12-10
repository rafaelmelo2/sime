import { expect, test } from "bun:test";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { collectDiff } from "../../src/validation/workspace-diff.ts";

async function git(root: string, ...args: string[]): Promise<void> {
  const process = Bun.spawn(["git", "-C", root, ...args], { stdout: "ignore", stderr: "ignore" });
  expect(await process.exited).toBe(0);
}

// Regressão: o avaliador reprovava tarefas que criavam arquivo novo (README.md),
// porque `git diff` não mostra arquivo não rastreado.
test("diff inclui arquivo novo ainda não rastreado", async () => {
  const root = await mkdtemp(join(tmpdir(), "sime-diff-"));
  await git(root, "init", "-q");
  await writeFile(join(root, "calc.ts"), "export const a = 1;\n");
  await git(root, "add", ".");
  await git(root, "-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qm", "init");
  await writeFile(join(root, "calc.ts"), "export const a = 2;\n");
  await writeFile(join(root, "README.md"), "# Calc\n\nmultiply e divide\n");

  const diff = await collectDiff(root);

  expect(diff).toContain("export const a = 2;");
  expect(diff).toContain("README.md");
  expect(diff).toContain("multiply e divide");
});
