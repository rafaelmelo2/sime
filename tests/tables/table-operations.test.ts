import { expect, test } from "bun:test";
import { compareTables } from "../../src/tables/compare-tables.ts";
import { formatSelection, formatSummary } from "../../src/tables/format-table.ts";
import { parseFilter, selectRows } from "../../src/tables/select-rows.ts";
import { summarizeTable } from "../../src/tables/summarize-table.ts";
import { buildTable } from "../../src/tables/table.ts";

const SALES = buildTable(
  [
    "pedido;cliente;região;valor;data;pago",
    "1001;Ana;Sul;1.500,00;05/01/2024;sim",
    "1002;Bruno;Norte;320,50;2024-01-09;não",
    "1003;Ana;Sul;980,25;15/02/2024;sim",
    "1004;Carla;Norte;;20/02/2024;sim",
    "1005;Ana;Leste;2.100,00;03/03/2024;não",
    "1006;Davi;Sul;75,00;10/03/2024;sim",
  ].join("\n"),
);

test("resumo: linhas, tipos, nulos, estatísticas, datas e mais frequentes", () => {
  const summary = summarizeTable(SALES);
  expect(summary.rowCount).toBe(6);
  expect(summary.columnCount).toBe(6);
  const byName = Object.fromEntries(summary.columns.map((column) => [column.name, column]));
  expect(byName.valor?.type).toBe("number");
  expect(byName.valor?.nullCount).toBe(1);
  expect(byName.valor?.numeric).toEqual({ min: 75, max: 2100, mean: 995.15, sum: 4975.75 });
  expect(byName.data?.dateRange).toEqual({ min: "2024-01-05", max: "2024-03-10" });
  expect(byName.pago?.type).toBe("boolean");
  expect(byName.cliente?.topValues?.[0]).toEqual({ value: "Ana", count: 3 });
  expect(byName.pedido?.type).toBe("number");
  expect(formatSummary(summary)).toContain(
    "valor [number], nulos: 1, mín 75, máx 2100, média 995.15, soma 4975.75",
  );
});

test("filtro numérico, de texto, de data e contém", () => {
  const run = (where: string) => selectRows(SALES, { where: parseFilter(where), limit: 50 });
  expect(run("valor >= 1000").rows.map((row) => row[0])).toEqual(["1001", "1005"]);
  expect(run("cliente = ana").matchedCount).toBe(3);
  expect(run("região != Sul").rows.map((row) => row[0])).toEqual(["1002", "1004", "1005"]);
  expect(run("data < 01/02/2024").rows.map((row) => row[0])).toEqual(["1001", "1002"]);
  expect(run("cliente contém AR").rows.map((row) => row[1])).toEqual(["Carla"]);
  expect(run("pago = sim").matchedCount).toBe(4);
});

test("célula vazia só passa em diferente de; colunas escolhidas e limite com total real", () => {
  const empty = selectRows(SALES, { where: parseFilter("valor > 0"), limit: 50 });
  expect(empty.matchedCount).toBe(5);
  const selected = selectRows(SALES, {
    where: parseFilter("região = Sul"),
    columns: ["cliente", "valor"],
    limit: 2,
  });
  expect(selected.headers).toEqual(["cliente", "valor"]);
  expect(selected.rows).toEqual([
    ["Ana", "1.500,00"],
    ["Ana", "980,25"],
  ]);
  expect(selected.matchedCount).toBe(3);
  expect(formatSelection(selected)).toContain("mostrando 2 de 3 linhas");
});

test("parseFilter: operador mais cedo vence e erros dizem o esperado", () => {
  expect(parseFilter("nome contém a=b")).toEqual({
    column: "nome",
    operator: "contém",
    value: "a=b",
  });
  expect(parseFilter("valor>=10")).toEqual({ column: "valor", operator: ">=", value: "10" });
  expect(() => parseFilter("sem operador")).toThrow("coluna op valor");
  expect(() => selectRows(SALES, { where: parseFilter("inexistente = 1"), limit: 5 })).toThrow(
    "colunas:",
  );
  expect(() => selectRows(SALES, { where: parseFilter("valor > abc"), limit: 5 })).toThrow(
    'recebi "abc"',
  );
});

const BEFORE = buildTable(
  "sku,produto,preço,estoque\nA1,Caneta,1.50,10\nB2,Lápis,0.80,25\nC3,Caderno,12.00,5\nD4,Borracha,0.50,40",
);
const AFTER = buildTable(
  "sku;produto;preço;estoque;cor\nA1;Caneta;1,50;10;azul\nB2;Lápis;0,90;20;preto\nD4;Borracha;0,50;40;branco\nE5;Régua;3,00;8;verde",
);

test("comparar: só em A, só em B, alteradas com as células diferentes", () => {
  const result = compareTables(BEFORE, AFTER, "sku", 20);
  expect(result.counts).toEqual({ onlyInA: 1, onlyInB: 1, changed: 1, unchanged: 2 });
  expect(result.onlyInA[0]?.key).toBe("C3");
  expect(result.onlyInB[0]?.row.produto).toBe("Régua");
  expect(result.changed).toEqual([
    {
      key: "B2",
      changes: [
        { column: "preço", before: "0.80", after: "0,90" },
        { column: "estoque", before: "25", after: "20" },
      ],
    },
  ]);
  expect(result.columnsOnlyInB).toEqual(["cor"]);
});

test("comparar: 1.50 e 1,50 são o mesmo número, limite corta listas mas não os totais", () => {
  const result = compareTables(BEFORE, AFTER, "sku", 0);
  expect(result.counts.changed).toBe(1);
  expect(result.changed).toEqual([]);
  expect(result.onlyInA).toEqual([]);
});

test("comparar: chave repetida ou inexistente falha com o motivo", () => {
  const duplicated = buildTable("sku,x\nA,1\nA,2");
  expect(() => compareTables(duplicated, BEFORE, "sku", 5)).toThrow('"A" aparece mais de uma vez');
  expect(() => compareTables(BEFORE, AFTER, "codigo", 5)).toThrow("colunas:");
});
