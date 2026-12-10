import { parseNumber } from "./column-types.ts";
import { findColumn, type Table } from "./table.ts";

export type CellChange = Readonly<{ column: string; before: string; after: string }>;
export type RowEntry = Readonly<{ key: string; row: Readonly<Record<string, string>> }>;
export type ChangedRow = Readonly<{ key: string; changes: readonly CellChange[] }>;

export type TableComparison = Readonly<{
  /** Totais reais; as listas abaixo são cortadas em `limit`. */
  counts: Readonly<{ onlyInA: number; onlyInB: number; changed: number; unchanged: number }>;
  onlyInA: readonly RowEntry[];
  onlyInB: readonly RowEntry[];
  changed: readonly ChangedRow[];
  /** Colunas que existem em só uma das tabelas e por isso ficam fora da comparação de células. */
  columnsOnlyInA: readonly string[];
  columnsOnlyInB: readonly string[];
}>;

function indexByKey(
  table: Table,
  keyColumn: number,
  label: string,
): Map<string, readonly string[]> {
  const byKey = new Map<string, readonly string[]>();
  for (const row of table.rows) {
    const key = (row[keyColumn] ?? "").trim();
    if (byKey.has(key)) {
      throw new Error(
        `Chave repetida em ${label}: o valor "${key}" aparece mais de uma vez; escolha uma coluna única.`,
      );
    }
    byKey.set(key, row);
  }
  return byKey;
}

function toRecord(table: Table, row: readonly string[]): Record<string, string> {
  return Object.fromEntries(table.headers.map((header, index) => [header, row[index] ?? ""]));
}

/** `1,50` e `1.5` são o mesmo número: não contam como alteração. */
function isSameCell(before: string, after: string): boolean {
  const left = before.trim();
  const right = after.trim();
  if (left === right) return true;
  const leftNumber = parseNumber(left);
  return leftNumber !== undefined && leftNumber === parseNumber(right);
}

function diffRow(
  a: Table,
  b: Table,
  rowA: readonly string[],
  rowB: readonly string[],
): CellChange[] {
  const changes: CellChange[] = [];
  for (const [indexA, column] of a.headers.entries()) {
    const indexB = b.headers.indexOf(column);
    const before = rowA[indexA] ?? "";
    const after = indexB === -1 ? undefined : (rowB[indexB] ?? "");
    if (after !== undefined && !isSameCell(before, after)) changes.push({ column, before, after });
  }
  return changes;
}

export function compareTables(a: Table, b: Table, key: string, limit: number): TableComparison {
  const keyA = findColumn(a, key);
  const keyB = findColumn(b, key);
  const rowsA = indexByKey(a, keyA, "A");
  const rowsB = indexByKey(b, keyB, "B");
  const keyName = a.headers[keyA] ?? key;
  const onlyInA = [...rowsA].filter(([k]) => !rowsB.has(k));
  const onlyInB = [...rowsB].filter(([k]) => !rowsA.has(k));
  const changed: ChangedRow[] = [];
  for (const [rowKey, rowA] of rowsA) {
    const rowB = rowsB.get(rowKey);
    const changes = rowB ? diffRow(a, b, rowA, rowB).filter((c) => c.column !== keyName) : [];
    if (changes.length > 0) changed.push({ key: rowKey, changes });
  }
  const commonRows = rowsA.size - onlyInA.length;
  return {
    counts: {
      onlyInA: onlyInA.length,
      onlyInB: onlyInB.length,
      changed: changed.length,
      unchanged: commonRows - changed.length,
    },
    onlyInA: onlyInA.slice(0, limit).map(([k, row]) => ({ key: k, row: toRecord(a, row) })),
    onlyInB: onlyInB.slice(0, limit).map(([k, row]) => ({ key: k, row: toRecord(b, row) })),
    changed: changed.slice(0, limit),
    columnsOnlyInA: a.headers.filter((header) => !b.headers.includes(header)),
    columnsOnlyInB: b.headers.filter((header) => !a.headers.includes(header)),
  };
}
