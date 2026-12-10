import { existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { dirname, extname } from "node:path";
import { z } from "zod";
import { resolveWritablePath } from "../permissions/path-guard.ts";
import { buildXlsx } from "../tables/xlsx-writer.ts";
import { buildDocx, DocxBlockSchema } from "./docx-document.ts";
import { defineTool, type RegisteredTool } from "./registry.ts";
import type { ToolContext } from "./types.ts";

/** Escrita de XLSX e DOCX: mesmo risco e mesma aprovação de `write_file` (ADR 0007). */

const MAX_SHEETS = 20;
const MAX_COLUMNS = 200;
const MAX_ROWS = 10_000;
const MAX_BLOCKS = 1000;
/** Limites do Excel: nome de aba até 31 caracteres e sem `[ ] : * ? / \`. */
const SHEET_NAME = /^[^[\]:*?/\\]{1,31}$/;

const CellSchema = z.union([z.string(), z.number(), z.boolean(), z.null()]);

const SheetSchema = z.object({
  name: z.string().regex(SHEET_NAME, "nome de aba: 1 a 31 caracteres, sem [ ] : * ? / \\"),
  headers: z.array(z.string()).min(1).max(MAX_COLUMNS),
  rows: z.array(z.array(CellSchema).max(MAX_COLUMNS)).max(MAX_ROWS),
});

const XlsxInputSchema = z.object({
  path: z.string().min(1).describe("Caminho .xlsx dentro do workspace"),
  sheets: z
    .array(SheetSchema)
    .min(1)
    .max(MAX_SHEETS)
    .refine(
      (sheets) => new Set(sheets.map((sheet) => sheet.name.toLowerCase())).size === sheets.length,
      "nomes de aba repetidos",
    )
    .describe("Abas com cabeçalho e linhas; células de texto, número, booleano ou null"),
});

const DocxInputSchema = z.object({
  path: z.string().min(1).describe("Caminho .docx dentro do workspace"),
  blocks: z
    .array(DocxBlockSchema)
    .min(1)
    .max(MAX_BLOCKS)
    .describe(
      "Blocos em ordem: heading (text, level), paragraph (text), list (items, ordered), table (headers, rows)",
    ),
});

function requireExtension(path: string, extension: string): void {
  const actual = extname(path).toLowerCase();
  if (actual !== extension) {
    throw new Error(
      `Extensão errada: recebi "${actual || "nenhuma"}" em ${path}; esperado ${extension}.`,
    );
  }
}

function describeWrite(rawPath: string, context: ToolContext, detail: string): string {
  const path = resolveWritablePath(rawPath, context);
  return `${existsSync(path) ? "Sobrescrever" : "Criar"} ${path} (${detail})`;
}

async function writeBytes(
  rawPath: string,
  context: ToolContext,
  bytes: Uint8Array,
): Promise<string> {
  const path = resolveWritablePath(rawPath, context);
  const action = existsSync(path) ? "Sobrescrito" : "Criado";
  await mkdir(dirname(path), { recursive: true });
  const written = await Bun.write(path, bytes);
  return `${action}: ${path} (${written} bytes).`;
}

export const writeXlsxTool: RegisteredTool = defineTool({
  name: "write_xlsx",
  description:
    "Cria ou sobrescreve uma planilha .xlsx com uma ou mais abas (cabeçalho e linhas). Texto que começa com =, +, - ou @ ganha um apóstrofo para nunca virar fórmula.",
  risk: "write",
  inputSchema: XlsxInputSchema,
  describeCall: (input, context) => {
    const rows = input.sheets.reduce((total, sheet) => total + sheet.rows.length, 0);
    return describeWrite(input.path, context, `${input.sheets.length} aba(s), ${rows} linha(s)`);
  },
  run: async (input, context) => {
    requireExtension(input.path, ".xlsx");
    const bytes = await buildXlsx(input.sheets);
    return { ok: true, output: await writeBytes(input.path, context, bytes) };
  },
});

export const writeDocxTool: RegisteredTool = defineTool({
  name: "write_docx",
  description:
    "Cria ou sobrescreve um documento .docx a partir de blocos simples: título com nível, parágrafo, lista (com ou sem número) e tabela.",
  risk: "write",
  inputSchema: DocxInputSchema,
  describeCall: (input, context) =>
    describeWrite(input.path, context, `${input.blocks.length} bloco(s)`),
  run: async (input, context) => {
    requireExtension(input.path, ".docx");
    const bytes = await buildDocx(input.blocks);
    return { ok: true, output: await writeBytes(input.path, context, bytes) };
  },
});

export const DOCUMENT_WRITE_TOOLS = [writeXlsxTool, writeDocxTool] as const;
