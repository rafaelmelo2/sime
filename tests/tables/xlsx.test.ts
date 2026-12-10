import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { cellToText, readXlsxTable } from "../../src/tables/xlsx-reader.ts";
import { buildXlsx, neutralizeFormula } from "../../src/tables/xlsx-writer.ts";
import { DOCUMENT_WRITE_TOOLS } from "../../src/tools/document-write-tools.ts";
import { createToolRegistry } from "../../src/tools/registry.ts";
import { TABLE_TOOLS } from "../../src/tools/table-tools.ts";
import { makeContext, makeWorkspace } from "../helpers.ts";

const registry = createToolRegistry([...TABLE_TOOLS, ...DOCUMENT_WRITE_TOOLS]);

const SALES = {
  name: "Vendas",
  headers: ["id", "cliente", "valor", "pago"],
  rows: [
    [1, "Ana", 1500.5, true],
    [2, "Bruno", 200, false],
    [3, "Carla", 999, true],
  ],
};
const NOTES = { name: "Notas", headers: ["texto"], rows: [["oi"]] };

test("neutraliza texto que começa como fórmula e deixa o resto intacto", () => {
  for (const risky of ["=SUM(A1)", "+1", "-2+3", "@cmd"]) {
    expect(neutralizeFormula(risky)).toBe(`'${risky}`);
  }
  expect(neutralizeFormula("valor = 3")).toBe("valor = 3");
  expect(neutralizeFormula("")).toBe("");
});

test("escreve e lê de volta: abas, tipos e fórmula neutralizada", async () => {
  const bytes = await buildXlsx([
    SALES,
    { name: "Riscos", headers: ["entrada"], rows: [['=HYPERLINK("x")'], [-5]] },
  ]);
  const first = await readXlsxTable(bytes);
  expect(first.sheet).toBe("Vendas");
  expect(first.sheets).toEqual(["Vendas", "Riscos"]);
  expect(first.table.headers).toEqual(SALES.headers);
  expect(first.table.types).toEqual(["number", "text", "number", "boolean"]);
  expect(first.table.rows[0]).toEqual(["1", "Ana", "1500.5", "true"]);
  const risks = await readXlsxTable(bytes, "riscos");
  expect(risks.table.rows.map((row) => row[0])).toEqual(['\'=HYPERLINK("x")', "-5"]);
});

test("célula de data do Excel vira aaaa-mm-dd, com hora só quando existe", () => {
  expect(cellToText(new Date(Date.UTC(2026, 11, 10)))).toBe("2026-12-10");
  expect(cellToText(new Date(Date.UTC(2026, 11, 10, 14, 30)))).toBe("2026-12-10T14:30:00");
  expect(cellToText(null)).toBe("");
  expect(cellToText(false)).toBe("false");
});

test("aba inexistente diz quais existem", async () => {
  const bytes = await buildXlsx([SALES, NOTES]);
  await expect(readXlsxTable(bytes, "Outra")).rejects.toThrow(
    'Aba "Outra" não existe; abas: Vendas, Notas.',
  );
});

test("arquivo que não é XLSX vira erro claro", async () => {
  await expect(readXlsxTable(new TextEncoder().encode("não é zip"))).rejects.toThrow(
    "XLSX ilegível",
  );
});

test("write_xlsx pede aprovação e as ferramentas de planilha leem o arquivo", async () => {
  const root = makeWorkspace();
  const risks = registry.risks().filter((entry) => entry.tool === "write_xlsx");
  expect(risks).toEqual([{ tool: "write_xlsx", risk: "write" }]);
  const written = await registry.execute(
    "write_xlsx",
    { path: "saida/vendas.xlsx", sheets: [SALES, NOTES] },
    makeContext(root),
  );
  expect(written.ok).toBe(true);
  expect(readFileSync(join(root, "saida/vendas.xlsx")).subarray(0, 2).toString()).toBe("PK");
  const summary = await registry.execute(
    "table_summary",
    { path: "saida/vendas.xlsx" },
    makeContext(root),
  );
  expect(summary.output).toContain("Aba: Vendas (abas do arquivo: Vendas, Notas)");
  expect(summary.output).toContain("3 linhas, 4 colunas.");
  expect(summary.output).toContain("soma 2699.5");
  const query = await registry.execute(
    "table_query",
    { path: "saida/vendas.xlsx", where: "valor >= 999", columns: ["cliente"] },
    makeContext(root),
  );
  expect(query.output).toContain("| Ana |");
  expect(query.output).not.toContain("Bruno");
  const notes = await registry.execute(
    "table_summary",
    { path: "saida/vendas.xlsx", sheet: "Notas" },
    makeContext(root),
  );
  expect(notes.output).toContain("1 linhas, 1 colunas.");
});

test("write_xlsx recusado pelo usuário não escreve e extensão errada falha", async () => {
  const root = makeWorkspace();
  const denied = await registry.execute(
    "write_xlsx",
    { path: "x.xlsx", sheets: [SALES] },
    makeContext(root, false),
  );
  expect(denied.ok).toBe(false);
  const wrong = await registry.execute(
    "write_xlsx",
    { path: "x.csv", sheets: [SALES] },
    makeContext(root),
  );
  expect(wrong.ok).toBe(false);
  expect(wrong.output).toContain("esperado .xlsx");
});

test("table_compare compara duas abas de XLSX", async () => {
  const root = makeWorkspace();
  const changed = {
    ...SALES,
    name: "Nova",
    rows: [
      [1, "Ana", 1600, true],
      [2, "Bruno", 200, false],
    ],
  };
  await Bun.write(join(root, "v.xlsx"), await buildXlsx([SALES, changed]));
  const outcome = await registry.execute(
    "table_compare",
    { pathA: "v.xlsx", pathB: "v.xlsx", sheetB: "Nova", key: "id" },
    makeContext(root),
  );
  expect(outcome.output).toContain("Só em A: 1");
  expect(outcome.output).toContain('valor: "1500.5" -> "1600"');
});
