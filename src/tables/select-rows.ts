import { parseBoolean, parseDate, parseNumber } from "./column-types.ts";
import { findColumn, type Table } from "./table.ts";

export type FilterOperator = "=" | "!=" | ">" | "<" | ">=" | "<=" | "contém";

export type RowFilter = Readonly<{ column: string; operator: FilterOperator; value: string }>;

export type SelectOptions = Readonly<{
  where?: RowFilter;
  /** Colunas devolvidas, na ordem pedida; sem isso, todas. */
  columns?: readonly string[];
  limit: number;
}>;

export type SelectedRows = Readonly<{
  headers: readonly string[];
  rows: readonly (readonly string[])[];
  /** Linhas que passaram no filtro, antes do limite. */
  matchedCount: number;
}>;

const SYMBOL_FILTER = /^(.+?)\s*(>=|<=|!=|=|>|<)\s*(.*)$/s;
const CONTAINS_FILTER = /^(.+?)\s+(contém|contem)\s+(.*)$/is;

/** Lê `coluna op valor`; vence o operador que aparece primeiro no texto. */
export function parseFilter(text: string): RowFilter {
  const symbol = SYMBOL_FILTER.exec(text.trim());
  const contains = CONTAINS_FILTER.exec(text.trim());
  const useContains =
    contains && (!symbol || (contains[1] ?? "").length < (symbol[1] ?? "").length);
  const match = useContains ? contains : symbol;
  if (!match) {
    throw new Error(
      `Filtro inválido: recebi "${text}"; esperado "coluna op valor" com op em =, !=, >, <, >=, <= ou contém.`,
    );
  }
  const operator = useContains ? "contém" : (match[2] as FilterOperator);
  return { column: (match[1] ?? "").trim(), operator, value: (match[3] ?? "").trim() };
}

type Comparable = number | string | boolean;

function parseTyped(cell: string, type: Table["types"][number], filter: RowFilter): Comparable {
  const parsers = { number: parseNumber, date: parseDate, boolean: parseBoolean } as const;
  if (type === "text") return cell.toLowerCase();
  const parsed = parsers[type](cell);
  if (parsed === undefined) {
    throw new Error(
      `Valor inválido no filtro: recebi "${cell}" para a coluna "${filter.column}" (${type}).`,
    );
  }
  return parsed;
}

function compareValues(left: Comparable, right: Comparable): number {
  if (typeof left === "string" && typeof right === "string") return left.localeCompare(right);
  return Number(left) - Number(right);
}

function testOrdered(operator: FilterOperator, order: number): boolean {
  const tests: Readonly<Record<FilterOperator, boolean>> = {
    "=": order === 0,
    "!=": order !== 0,
    ">": order > 0,
    "<": order < 0,
    ">=": order >= 0,
    "<=": order <= 0,
    contém: false,
  };
  return tests[operator];
}

function buildPredicate(table: Table, filter: RowFilter): (row: readonly string[]) => boolean {
  const column = findColumn(table, filter.column);
  const type = table.types[column] ?? "text";
  if (filter.operator === "contém") {
    const needle = filter.value.toLowerCase();
    return (row) => (row[column] ?? "").toLowerCase().includes(needle);
  }
  const target = parseTyped(filter.value, type, filter);
  return (row) => {
    const cell = (row[column] ?? "").trim();
    // Célula vazia é nulo: só "diferente de" a aceita.
    if (cell === "") return filter.operator === "!=";
    return testOrdered(filter.operator, compareValues(parseTyped(cell, type, filter), target));
  };
}

export function selectRows(table: Table, options: SelectOptions): SelectedRows {
  const matches = options.where
    ? table.rows.filter(buildPredicate(table, options.where))
    : table.rows;
  const indexes = options.columns
    ? options.columns.map((name) => findColumn(table, name))
    : table.headers.map((_header, index) => index);
  return {
    headers: indexes.map((index) => table.headers[index] ?? ""),
    rows: matches.slice(0, options.limit).map((row) => indexes.map((index) => row[index] ?? "")),
    matchedCount: matches.length,
  };
}
