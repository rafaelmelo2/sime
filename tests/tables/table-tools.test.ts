import { expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createToolRegistry } from "../../src/tools/registry.ts";
import { TABLE_TOOLS } from "../../src/tools/table-tools.ts";
import { makeContext, makeWorkspace } from "../helpers.ts";

const registry = createToolRegistry([...TABLE_TOOLS]);

function workspaceWith(files: Record<string, string>): string {
  const root = makeWorkspace();
  for (const [name, content] of Object.entries(files)) writeFileSync(join(root, name), content);
  return root;
}

test("as três ferramentas são risco read, sem pedir aprovação", async () => {
  expect(registry.risks().map((entry) => entry.risk)).toEqual(["read", "read", "read"]);
  const root = workspaceWith({ "v.csv": "item;valor\nA;10\nB;20,5\n" });
  const outcome = await registry.execute(
    "table_summary",
    { path: "v.csv" },
    makeContext(root, false),
  );
  expect(outcome.ok).toBe(true);
  expect(outcome.output).toContain("2 linhas, 2 colunas.");
  expect(outcome.output).toContain("soma 30.5");
});

test("table_query e table_compare devolvem o resultado de negócio", async () => {
  const root = workspaceWith({
    "a.csv": "id,total\n1,100\n2,200\n",
    "b.csv": "id,total\n1,100\n2,250\n3,10\n",
  });
  const context = makeContext(root);
  const query = await registry.execute(
    "table_query",
    { path: "b.csv", where: "total > 50", columns: ["id"] },
    context,
  );
  expect(query.output).toContain("| 2 |");
  expect(query.output).not.toContain("| 3 |");
  const compare = await registry.execute(
    "table_compare",
    { pathA: "a.csv", pathB: "b.csv", key: "id" },
    context,
  );
  expect(compare.output).toContain("só em B: 1");
  expect(compare.output).toContain('total: "200" -> "250"');
});

test(".xls e .ods continuam recusados com a saída clara", async () => {
  const root = workspaceWith({ "antiga.xls": "binário", "livre.ods": "binário" });
  for (const path of ["antiga.xls", "livre.ods"]) {
    const outcome = await registry.execute("table_summary", { path }, makeContext(root));
    expect(outcome.ok).toBe(false);
    expect(outcome.output).toContain("não suportado; exporte como XLSX ou CSV");
  }
});

test("arquivo fora das raízes é recusado como no read_file", async () => {
  const outside = workspaceWith({ "fora.csv": "a\n1\n" });
  const root = makeWorkspace();
  mkdirSync(join(root, "sub"));
  const outcome = await registry.execute(
    "table_summary",
    { path: join(outside, "fora.csv") },
    makeContext(root),
  );
  expect(outcome.ok).toBe(false);
  expect(outcome.output).toContain("fora das raízes");
});
