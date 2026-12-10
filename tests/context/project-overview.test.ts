import { expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createCodeParser } from "../../src/context/code-parser.ts";
import { indexWorkspace } from "../../src/context/indexer.ts";
import { buildProjectOverview } from "../../src/context/project-overview.ts";
import { estimateTokens } from "../../src/context/types.ts";
import { makeWorkspace } from "../helpers.ts";
import { openTestStore } from "./knowledge-fixtures.ts";

async function indexedProject() {
  const root = makeWorkspace();
  mkdirSync(join(root, "src", "core"), { recursive: true });
  writeFileSync(
    join(root, "README.md"),
    "# Projeto\n\nFerramenta que lê configuração.\n\nOutro.\n",
  );
  writeFileSync(
    join(root, "src", "core", "config.ts"),
    "export function parseConfig() { return 1; }\n",
  );
  writeFileSync(
    join(root, "src", "app.ts"),
    "export function main() { parseConfig(); }\nexport function again() { parseConfig(); main(); }\n",
  );
  const store = openTestStore();
  await indexWorkspace({ store, parser: createCodeParser(), workspaceRoot: root });
  return { root, store };
}

test("visão traz resumo, README, símbolo mais chamado e pastas", async () => {
  const { root, store } = await indexedProject();
  const text = buildProjectOverview({ store, workspaceRoot: root, budgetTokens: 2000 });

  expect(text).toContain("Arquivos indexados: 3");
  expect(text).toContain("typescript 2");
  expect(text).toContain("Ferramenta que lê configuração.");
  expect(text).not.toContain("Outro.");
  expect(text).toContain("src/core/config.ts: parseConfig (function)");
  expect(text).toContain("src/ 2");
  expect(text).toContain("src/core/ 1");
});

test("símbolo central vem antes do menos chamado", async () => {
  const { root, store } = await indexedProject();
  const text = buildProjectOverview({ store, workspaceRoot: root, budgetTokens: 2000 });
  expect(text.indexOf("parseConfig (function)")).toBeLessThan(text.indexOf("src/app.ts: main"));
});

test("símbolos de testes ficam fora do ranking", async () => {
  const { root, store } = await indexedProject();
  mkdirSync(join(root, "tests"));
  writeFileSync(join(root, "tests", "helper.ts"), "export function makeThing() { return 1; }\n");
  writeFileSync(
    join(root, "src", "uses.ts"),
    "export function u1() { makeThing(); }\nexport function u2() { makeThing(); makeThing(); }\n",
  );
  await indexWorkspace({ store, parser: createCodeParser(), workspaceRoot: root });
  const text = buildProjectOverview({ store, workspaceRoot: root, budgetTokens: 2000 });
  expect(text).not.toContain("makeThing");
});

test("nunca passa do orçamento e preserva o que tem prioridade", async () => {
  const { root, store } = await indexedProject();
  for (const budget of [10, 40, 80, 150]) {
    const text = buildProjectOverview({ store, workspaceRoot: root, budgetTokens: budget });
    expect(estimateTokens(text)).toBeLessThanOrEqual(budget);
  }
  const small = buildProjectOverview({ store, workspaceRoot: root, budgetTokens: 40 });
  expect(small).toContain("# Projeto");
});
