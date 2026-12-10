import type { TableComparison } from "./compare-tables.ts";
import type { SelectedRows } from "./select-rows.ts";
import type { ColumnSummary, TableSummary } from "./summarize-table.ts";

const DECIMALS = 4;

export function formatNumber(value: number): string {
  return String(Number(value.toFixed(DECIMALS)));
}

function describeColumn(column: ColumnSummary): string {
  const head = `- ${column.name} [${column.type}], nulos: ${column.nullCount}`;
  if (column.numeric) {
    const { min, max, mean, sum } = column.numeric;
    return `${head}, mín ${formatNumber(min)}, máx ${formatNumber(max)}, média ${formatNumber(mean)}, soma ${formatNumber(sum)}`;
  }
  if (column.dateRange) return `${head}, de ${column.dateRange.min} a ${column.dateRange.max}`;
  const top = (column.topValues ?? []).map((item) => `${item.value} (${item.count})`).join("; ");
  return top ? `${head}, mais frequentes: ${top}` : head;
}

export function formatSummary(summary: TableSummary): string {
  const lines = summary.columns.map(describeColumn);
  return [`${summary.rowCount} linhas, ${summary.columnCount} colunas.`, ...lines].join("\n");
}

function formatCell(cell: string): string {
  return cell.replaceAll("|", "\\|").replaceAll("\n", " ");
}

function formatRow(cells: readonly string[]): string {
  return `| ${cells.map(formatCell).join(" | ")} |`;
}

export function formatSelection(selection: SelectedRows): string {
  const separator = formatRow(selection.headers.map(() => "---"));
  const lines = [formatRow(selection.headers), separator, ...selection.rows.map(formatRow)];
  const shown = selection.rows.length;
  const notice =
    shown < selection.matchedCount
      ? `\n[mostrando ${shown} de ${selection.matchedCount} linhas; aumente limit ou refine where]`
      : `\n${selection.matchedCount} linhas.`;
  return `${lines.join("\n")}${notice}`;
}

function formatEntries(
  title: string,
  entries: TableComparison["onlyInA"],
  total: number,
): string[] {
  if (total === 0) return [];
  const lines = entries.map((entry) => `- ${entry.key}: ${JSON.stringify(entry.row)}`);
  const more = total > entries.length ? [`  [mais ${total - entries.length} não listadas]`] : [];
  return [`${title} (${total}):`, ...lines, ...more];
}

function formatChanged(comparison: TableComparison): string[] {
  const { changed, counts } = comparison;
  if (counts.changed === 0) return [];
  const lines = changed.map((row) => {
    const cells = row.changes.map((c) => `${c.column}: "${c.before}" -> "${c.after}"`);
    return `- ${row.key}: ${cells.join("; ")}`;
  });
  const more =
    counts.changed > changed.length
      ? [`  [mais ${counts.changed - changed.length} não listadas]`]
      : [];
  return [`Alteradas (${counts.changed}):`, ...lines, ...more];
}

export function formatComparison(comparison: TableComparison): string {
  const { counts } = comparison;
  const header = `Só em A: ${counts.onlyInA}; só em B: ${counts.onlyInB}; alteradas: ${counts.changed}; iguais: ${counts.unchanged}.`;
  const columns = [
    ...(comparison.columnsOnlyInA.length
      ? [`Colunas só em A: ${comparison.columnsOnlyInA.join(", ")}`]
      : []),
    ...(comparison.columnsOnlyInB.length
      ? [`Colunas só em B: ${comparison.columnsOnlyInB.join(", ")}`]
      : []),
  ];
  return [
    header,
    ...columns,
    ...formatEntries("Só em A", comparison.onlyInA, counts.onlyInA),
    ...formatEntries("Só em B", comparison.onlyInB, counts.onlyInB),
    ...formatChanged(comparison),
  ].join("\n");
}
