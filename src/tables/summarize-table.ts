import type { ColumnType } from "./column-types.ts";
import { formatDate, parseDate, parseNumber } from "./column-types.ts";
import type { Table } from "./table.ts";

const TOP_VALUES_COUNT = 5;

export type NumericStats = Readonly<{ min: number; max: number; mean: number; sum: number }>;

export type ColumnSummary = Readonly<{
  name: string;
  type: ColumnType;
  nullCount: number;
  numeric?: NumericStats;
  /** Menor e maior data, no formato aaaa-mm-dd. */
  dateRange?: Readonly<{ min: string; max: string }>;
  /** Até 5 valores mais frequentes, só em colunas de texto e booleanas. */
  topValues?: readonly Readonly<{ value: string; count: number }>[];
}>;

export type TableSummary = Readonly<{
  rowCount: number;
  columnCount: number;
  columns: readonly ColumnSummary[];
}>;

function numericStats(values: readonly number[]): NumericStats | undefined {
  if (values.length === 0) return undefined;
  const sum = values.reduce((total, value) => total + value, 0);
  return { min: Math.min(...values), max: Math.max(...values), mean: sum / values.length, sum };
}

function topValues(cells: readonly string[]): ColumnSummary["topValues"] {
  const counts = new Map<string, number>();
  for (const cell of cells) counts.set(cell, (counts.get(cell) ?? 0) + 1);
  return [...counts.entries()]
    .sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0]))
    .slice(0, TOP_VALUES_COUNT)
    .map(([value, count]) => ({ value, count }));
}

function dateRange(cells: readonly string[]): ColumnSummary["dateRange"] {
  const times = cells.map(parseDate).filter((time): time is number => time !== undefined);
  if (times.length === 0) return undefined;
  return { min: formatDate(Math.min(...times)), max: formatDate(Math.max(...times)) };
}

function summarizeColumn(table: Table, column: number): ColumnSummary {
  const name = table.headers[column] ?? "";
  const type = table.types[column] ?? "text";
  const all = table.rows.map((row) => (row[column] ?? "").trim());
  const filled = all.filter((cell) => cell !== "");
  const base = { name, type, nullCount: all.length - filled.length };
  if (type === "number") {
    const values = filled.map(parseNumber).filter((value): value is number => value !== undefined);
    return { ...base, numeric: numericStats(values) };
  }
  if (type === "date") return { ...base, dateRange: dateRange(filled) };
  return { ...base, topValues: topValues(filled) };
}

export function summarizeTable(table: Table): TableSummary {
  return {
    rowCount: table.rows.length,
    columnCount: table.headers.length,
    columns: table.headers.map((_header, column) => summarizeColumn(table, column)),
  };
}
