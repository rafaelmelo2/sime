import { ACCENT_TEXT_COLOR, MUTED_COLOR } from "../theme.ts";
import { truncate } from "../tool-format.ts";
import type { Row, Run, Style } from "./rows.ts";

export type MenuItem = Readonly<{ label: string; detail: string; note?: string }>;

const SELECTED: Style = { color: ACCENT_TEXT_COLOR, bold: true };
const DETAIL: Style = { dim: true };
const NOTE: Style = { color: MUTED_COLOR };

/** Janela de `max` itens que sempre contém o selecionado. */
export function menuWindow(count: number, selected: number, max: number): [number, number] {
  if (count <= max) return [0, count];
  const start = Math.min(Math.max(0, selected - Math.floor(max / 2)), count - max);
  return [start, start + max];
}

/**
 * Lista de escolha (paleta do "/", conversas do /resume): o selecionado leva "›" e destaque;
 * a coluna do rótulo tem a largura do maior rótulo visível.
 */
export function menuRows(
  items: readonly MenuItem[],
  selected: number,
  max: number,
  columns: number,
): Row[] {
  const [start, end] = menuWindow(items.length, selected, max);
  const visible = items.slice(start, end);
  const labelWidth = Math.min(
    Math.max(...visible.map((item) => item.label.length), 0),
    Math.floor(columns / 2),
  );
  const rows: Row[] = visible.map((item, offset) => {
    const isSelected = start + offset === selected;
    const label = truncate(item.label, labelWidth).padEnd(labelWidth);
    const room = Math.max(0, columns - labelWidth - 6);
    const runs: Run[] = [
      { text: isSelected ? "› " : "  ", style: SELECTED },
      { text: label, ...(isSelected ? { style: SELECTED } : {}) },
      { text: "  " },
      { text: truncate(item.detail, room), style: DETAIL },
    ];
    if (item.note) runs.push({ text: `  ${item.note}`, style: NOTE });
    return { prefix: [], content: runs, continues: false };
  });
  const hidden = items.length - visible.length;
  if (hidden > 0) {
    rows.push({
      prefix: [],
      content: [
        { text: `  ${start + 1} a ${end} de ${items.length} · ↑↓ para ver mais`, style: DETAIL },
      ],
      continues: false,
    });
  }
  return rows;
}
