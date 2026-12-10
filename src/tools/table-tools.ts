import { statSync } from "node:fs";
import { extname } from "node:path";
import { z } from "zod";
import { authorizeRead } from "../permissions/path-guard.ts";
import { compareTables } from "../tables/compare-tables.ts";
import { formatComparison, formatSelection, formatSummary } from "../tables/format-table.ts";
import { parseFilter, selectRows } from "../tables/select-rows.ts";
import { summarizeTable } from "../tables/summarize-table.ts";
import { buildTable, type Table } from "../tables/table.ts";
import { readXlsxTable } from "../tables/xlsx-reader.ts";
import {
  DEFAULT_TABLE_ROWS,
  MAX_TABLE_DIFFS,
  MAX_TABLE_FILE_BYTES,
  MAX_TABLE_ROWS,
} from "./limits.ts";
import { defineTool } from "./registry.ts";
import type { ToolContext } from "./types.ts";

const XLSX_EXTENSIONS: ReadonlySet<string> = new Set([".xlsx", ".xlsm"]);
const UNSUPPORTED_SPREADSHEET: ReadonlySet<string> = new Set([".xls", ".ods"]);

export function unsupportedSpreadsheetMessage(extension: string): string {
  return `Formato ${extension} não suportado; exporte como XLSX ou CSV.`;
}

const PathSchema = z
  .string()
  .min(1)
  .describe("Caminho do CSV, TSV ou XLSX, relativo ao workspace ou absoluto");
const SheetSchema = z
  .string()
  .min(1)
  .optional()
  .describe("Nome da aba do XLSX (padrão: a primeira); ignorado em CSV");

type LoadedTable = Readonly<{ table: Table; sheetNote: string }>;

async function loadTable(
  rawPath: string,
  context: ToolContext,
  sheet?: string,
): Promise<LoadedTable> {
  const extension = extname(rawPath).toLowerCase();
  if (UNSUPPORTED_SPREADSHEET.has(extension)) {
    throw new Error(unsupportedSpreadsheetMessage(extension));
  }
  const path = await authorizeRead(rawPath, context);
  const size = statSync(path).size;
  if (size > MAX_TABLE_FILE_BYTES) {
    throw new Error(
      `Planilha grande demais: "${rawPath}" tem ${size} bytes; máximo ${MAX_TABLE_FILE_BYTES}.`,
    );
  }
  if (!XLSX_EXTENSIONS.has(extension)) {
    return { table: buildTable(await Bun.file(path).text()), sheetNote: "" };
  }
  const xlsx = await readXlsxTable(await Bun.file(path).bytes(), sheet);
  const sheetNote = `Aba: ${xlsx.sheet} (abas do arquivo: ${xlsx.sheets.join(", ")})\n`;
  return { table: xlsx.table, sheetNote };
}

export const tableSummaryTool = defineTool({
  name: "table_summary",
  description:
    "Resume um CSV, TSV ou XLSX: linhas, colunas, tipos, nulos, mín/máx/média/soma dos números e valores mais frequentes dos textos. Os números vêm do cálculo, não de estimativa.",
  risk: "read",
  inputSchema: z.object({ path: PathSchema, sheet: SheetSchema }),
  describeCall: (input) => `Resumir a planilha ${input.path}`,
  run: async (input, context) => {
    const { table, sheetNote } = await loadTable(input.path, context, input.sheet);
    return { ok: true, output: `${sheetNote}${formatSummary(summarizeTable(table))}` };
  },
});

export const tableQueryTool = defineTool({
  name: "table_query",
  description:
    'Filtra linhas de um CSV, TSV ou XLSX. where é "coluna op valor" com op em =, !=, >, <, >=, <= ou contém (ex.: "valor >= 1000"). columns escolhe as colunas devolvidas.',
  risk: "read",
  inputSchema: z.object({
    path: PathSchema,
    sheet: SheetSchema,
    where: z.string().min(1).optional().describe('Filtro "coluna op valor"'),
    columns: z.array(z.string().min(1)).min(1).optional().describe("Colunas a devolver"),
    limit: z.number().int().min(1).max(MAX_TABLE_ROWS).optional(),
  }),
  describeCall: (input) => `Consultar a planilha ${input.path}`,
  run: async (input, context) => {
    const { table, sheetNote } = await loadTable(input.path, context, input.sheet);
    const selection = selectRows(table, {
      where: input.where ? parseFilter(input.where) : undefined,
      columns: input.columns,
      limit: input.limit ?? DEFAULT_TABLE_ROWS,
    });
    return { ok: true, output: `${sheetNote}${formatSelection(selection)}` };
  },
});

export const tableCompareTool = defineTool({
  name: "table_compare",
  description:
    "Compara duas planilhas (CSV, TSV ou XLSX) pela coluna-chave: linhas só em A, só em B e alteradas (com as células diferentes).",
  risk: "read",
  inputSchema: z.object({
    pathA: PathSchema,
    pathB: PathSchema,
    sheetA: SheetSchema,
    sheetB: SheetSchema,
    key: z.string().min(1).describe("Coluna que identifica a linha nas duas planilhas"),
  }),
  describeCall: (input) => `Comparar ${input.pathA} com ${input.pathB}`,
  run: async (input, context) => {
    const a = await loadTable(input.pathA, context, input.sheetA);
    const b = await loadTable(input.pathB, context, input.sheetB);
    const comparison = compareTables(a.table, b.table, input.key, MAX_TABLE_DIFFS);
    const notes = [a.sheetNote && `A: ${a.sheetNote}`, b.sheetNote && `B: ${b.sheetNote}`];
    return { ok: true, output: `${notes.join("")}${formatComparison(comparison)}` };
  },
});

export const TABLE_TOOLS = [tableSummaryTool, tableQueryTool, tableCompareTool] as const;
