import { statSync } from "node:fs";
import { extname } from "node:path";
import { z } from "zod";
import { authorizeRead } from "../permissions/path-guard.ts";
import { compareTables } from "../tables/compare-tables.ts";
import { formatComparison, formatSelection, formatSummary } from "../tables/format-table.ts";
import { parseFilter, selectRows } from "../tables/select-rows.ts";
import { summarizeTable } from "../tables/summarize-table.ts";
import { buildTable, type Table } from "../tables/table.ts";
import {
  DEFAULT_TABLE_ROWS,
  MAX_TABLE_DIFFS,
  MAX_TABLE_FILE_BYTES,
  MAX_TABLE_ROWS,
} from "./limits.ts";
import { defineTool } from "./registry.ts";
import type { ToolContext } from "./types.ts";

const UNSUPPORTED_SPREADSHEET = new Set([".xlsx", ".xls", ".xlsm", ".ods"]);
export const XLSX_UNSUPPORTED_MESSAGE = "XLSX ainda não suportado; exporte como CSV.";

const PathSchema = z
  .string()
  .min(1)
  .describe("Caminho do CSV/TSV, relativo ao workspace ou absoluto");

async function loadTable(rawPath: string, context: ToolContext): Promise<Table> {
  if (UNSUPPORTED_SPREADSHEET.has(extname(rawPath).toLowerCase())) {
    throw new Error(XLSX_UNSUPPORTED_MESSAGE);
  }
  const path = await authorizeRead(rawPath, context);
  const size = statSync(path).size;
  if (size > MAX_TABLE_FILE_BYTES) {
    throw new Error(
      `Planilha grande demais: "${rawPath}" tem ${size} bytes; máximo ${MAX_TABLE_FILE_BYTES}.`,
    );
  }
  return buildTable(await Bun.file(path).text());
}

export const tableSummaryTool = defineTool({
  name: "table_summary",
  description:
    "Resume um CSV/TSV: linhas, colunas, tipos, nulos, mín/máx/média/soma dos números e valores mais frequentes dos textos. Os números vêm do cálculo, não de estimativa.",
  risk: "read",
  inputSchema: z.object({ path: PathSchema }),
  describeCall: (input) => `Resumir a planilha ${input.path}`,
  run: async (input, context) => {
    const table = await loadTable(input.path, context);
    return { ok: true, output: formatSummary(summarizeTable(table)) };
  },
});

export const tableQueryTool = defineTool({
  name: "table_query",
  description:
    'Filtra linhas de um CSV/TSV. where é "coluna op valor" com op em =, !=, >, <, >=, <= ou contém (ex.: "valor >= 1000"). columns escolhe as colunas devolvidas.',
  risk: "read",
  inputSchema: z.object({
    path: PathSchema,
    where: z.string().min(1).optional().describe('Filtro "coluna op valor"'),
    columns: z.array(z.string().min(1)).min(1).optional().describe("Colunas a devolver"),
    limit: z.number().int().min(1).max(MAX_TABLE_ROWS).optional(),
  }),
  describeCall: (input) => `Consultar a planilha ${input.path}`,
  run: async (input, context) => {
    const table = await loadTable(input.path, context);
    const selection = selectRows(table, {
      where: input.where ? parseFilter(input.where) : undefined,
      columns: input.columns,
      limit: input.limit ?? DEFAULT_TABLE_ROWS,
    });
    return { ok: true, output: formatSelection(selection) };
  },
});

export const tableCompareTool = defineTool({
  name: "table_compare",
  description:
    "Compara dois CSV/TSV pela coluna-chave: linhas só em A, só em B e alteradas (com as células diferentes).",
  risk: "read",
  inputSchema: z.object({
    pathA: PathSchema,
    pathB: PathSchema,
    key: z.string().min(1).describe("Coluna que identifica a linha nas duas planilhas"),
  }),
  describeCall: (input) => `Comparar ${input.pathA} com ${input.pathB}`,
  run: async (input, context) => {
    const tableA = await loadTable(input.pathA, context);
    const tableB = await loadTable(input.pathB, context);
    const comparison = compareTables(tableA, tableB, input.key, MAX_TABLE_DIFFS);
    return { ok: true, output: formatComparison(comparison) };
  },
});

export const TABLE_TOOLS = [tableSummaryTool, tableQueryTool, tableCompareTool] as const;
