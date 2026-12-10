import readXlsxFile, { type Sheet } from "read-excel-file/universal-single-thread";
import { buildTableFromRows, type Table } from "./table.ts";

/**
 * Leitura de XLSX com read-excel-file (ADR 0007). A versão sem threads evita
 * workers, que não acompanham o executável compilado. As células viram texto e
 * passam pela mesma inferência de tipos do CSV: nada de lógica duplicada.
 */

export type XlsxTable = Readonly<{ table: Table; sheet: string; sheets: readonly string[] }>;

type XlsxCell = string | number | boolean | Date | null;

const MIDNIGHT_SUFFIX = "T00:00:00.000Z";

/** Data sem hora vira `aaaa-mm-dd`; com hora, ISO até os segundos (a inferência lê a data). */
function formatDateCell(date: Date): string {
  const iso = date.toISOString();
  return iso.endsWith(MIDNIGHT_SUFFIX) ? iso.slice(0, 10) : iso.slice(0, 19);
}

export function cellToText(cell: XlsxCell): string {
  if (cell === null) return "";
  if (cell instanceof Date) return formatDateCell(cell);
  return String(cell);
}

function isBlankRow(row: readonly string[]): boolean {
  return row.every((cell) => cell.trim() === "");
}

/** Linha mais larga que o cabeçalho é comum no Excel (anotação ao lado): o cabeçalho ganha colunas vazias. */
function toRecords(data: readonly (readonly XlsxCell[])[]): string[][] {
  const records = data.map((row) => row.map(cellToText)).filter((row) => !isBlankRow(row));
  const width = Math.max(0, ...records.map((row) => row.length));
  const [header] = records;
  if (header && header.length < width) {
    records[0] = [...header, ...new Array<string>(width - header.length).fill("")];
  }
  return records;
}

function pickSheet(sheets: readonly Sheet[], name?: string): Sheet {
  const names = sheets.map((sheet) => sheet.sheet).join(", ");
  const wanted = name?.trim().toLowerCase();
  const found = wanted ? sheets.find((sheet) => sheet.sheet.toLowerCase() === wanted) : sheets[0];
  if (!found) {
    throw new Error(
      name ? `Aba "${name}" não existe; abas: ${names}.` : "XLSX sem abas: esperado ao menos uma.",
    );
  }
  return found;
}

/** Lê uma aba (padrão: a primeira) e devolve a tabela mais a lista de abas do arquivo. */
export async function readXlsxTable(bytes: Uint8Array, sheetName?: string): Promise<XlsxTable> {
  let sheets: Sheet[];
  try {
    sheets = await readXlsxFile(bytes);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(`XLSX ilegível (${reason}); esperado um arquivo .xlsx válido.`);
  }
  const chosen = pickSheet(sheets, sheetName);
  return {
    table: buildTableFromRows(toRecords(chosen.data), `XLSX (aba "${chosen.sheet}")`),
    sheet: chosen.sheet,
    sheets: sheets.map((sheet) => sheet.sheet),
  };
}
