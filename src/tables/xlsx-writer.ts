import writeXlsxFile from "write-excel-file/universal-single-thread";

/** Geração de XLSX com write-excel-file, sem workers (ADR 0007). */

export type XlsxCellInput = string | number | boolean | null;

export type XlsxSheetInput = Readonly<{
  name: string;
  headers: readonly string[];
  rows: readonly (readonly XlsxCellInput[])[];
}>;

const FORMULA_START = /^[=+\-@]/;

/**
 * Texto que começa com `=`, `+`, `-` ou `@` ganha um apóstrofo na frente: ao virar
 * CSV ou ser colado em outra planilha, não pode ser lido como fórmula (security.md).
 * Números continuam números; só células de texto são tocadas.
 */
export function neutralizeFormula(text: string): string {
  return FORMULA_START.test(text) ? `'${text}` : text;
}

function toCell(cell: XlsxCellInput): string | number | boolean | null {
  return typeof cell === "string" ? neutralizeFormula(cell) : cell;
}

function checkWidth(sheet: XlsxSheetInput): void {
  const wide = sheet.rows.findIndex((row) => row.length > sheet.headers.length);
  if (wide !== -1) {
    throw new Error(
      `Aba "${sheet.name}": a linha ${wide + 1} tem ${sheet.rows[wide]?.length} células e o cabeçalho tem ${sheet.headers.length}.`,
    );
  }
}

/** Primeira linha é o cabeçalho em negrito; as demais vêm como o modelo mandou. */
export async function buildXlsx(sheets: readonly XlsxSheetInput[]): Promise<Uint8Array> {
  for (const sheet of sheets) checkWidth(sheet);
  const payload = sheets.map((sheet) => ({
    sheet: sheet.name,
    data: [
      sheet.headers.map((header) => ({
        value: neutralizeFormula(header),
        fontWeight: "bold" as const,
      })),
      ...sheet.rows.map((row) => row.map(toCell)),
    ],
  }));
  const buffer = await writeXlsxFile(payload).toArrayBuffer();
  return new Uint8Array(buffer);
}
