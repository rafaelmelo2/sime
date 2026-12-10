import { type ColumnType, inferColumnType } from "./column-types.ts";
import { parseCsv } from "./csv-parser.ts";

export type Table = Readonly<{
  headers: readonly string[];
  rows: readonly (readonly string[])[];
  types: readonly ColumnType[];
}>;

/** Cabeçalho vazio vira `coluna_N` e repetido ganha sufixo `_2`, `_3`: nome de coluna precisa ser único. */
function uniqueHeaders(raw: readonly string[]): string[] {
  const seen = new Map<string, number>();
  return raw.map((cell, index) => {
    const base = cell.trim() || `coluna_${index + 1}`;
    const count = (seen.get(base) ?? 0) + 1;
    seen.set(base, count);
    return count === 1 ? base : `${base}_${count}`;
  });
}

function padRow(
  row: readonly string[],
  width: number,
  recordNumber: number,
  format: string,
): string[] {
  if (row.length > width) {
    throw new Error(
      `${format} inválido: o registro ${recordNumber} tem ${row.length} células e o cabeçalho tem ${width}.`,
    );
  }
  return [...row, ...new Array<string>(width - row.length).fill("")];
}

/** Monta a tabela a partir de linhas já separadas em células; a primeira é o cabeçalho. */
export function buildTableFromRows(records: readonly (readonly string[])[], format = "CSV"): Table {
  const [rawHeader, ...rawRows] = records;
  if (!rawHeader) throw new Error(`${format} vazio: esperado ao menos uma linha de cabeçalho.`);
  const headers = uniqueHeaders(rawHeader);
  const rows = rawRows.map((row, index) => padRow(row, headers.length, index + 2, format));
  const types = headers.map((_header, column) =>
    inferColumnType(rows.map((row) => row[column] ?? "")),
  );
  return { headers, rows, types };
}

export function buildTable(text: string): Table {
  return buildTableFromRows(parseCsv(text));
}

export function findColumn(table: Table, name: string): number {
  const exact = table.headers.indexOf(name);
  const index =
    exact !== -1
      ? exact
      : table.headers.findIndex((header) => header.toLowerCase() === name.trim().toLowerCase());
  if (index === -1) {
    throw new Error(`Coluna "${name}" não existe; colunas: ${table.headers.join(", ")}.`);
  }
  return index;
}
