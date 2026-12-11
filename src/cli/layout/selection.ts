import { columnToOffset, type Row, runsText, runsWidth } from "./rows.ts";

/** Ponto da seleção: `row` é o índice absoluto na conversa, `col` a coluna da tela (0 = esquerda). */
export type Point = Readonly<{ row: number; col: number }>;
export type Selection = Readonly<{ anchor: Point; focus: Point }>;

function isBefore(a: Point, b: Point): boolean {
  return a.row < b.row || (a.row === b.row && a.col <= b.col);
}

export function orderSelection(selection: Selection): { start: Point; end: Point } {
  const { anchor, focus } = selection;
  return isBefore(anchor, focus) ? { start: anchor, end: focus } : { start: focus, end: anchor };
}

export function isEmptySelection(selection: Selection): boolean {
  const { anchor, focus } = selection;
  return anchor.row === focus.row && anchor.col === focus.col;
}

/** Intervalo do texto lógico da linha coberto pela seleção, em offsets de string. */
export function selectedOffsets(
  row: Row,
  rowIndex: number,
  selection: Selection,
): { from: number; to: number } | null {
  const { start, end } = orderSelection(selection);
  if (rowIndex < start.row || rowIndex > end.row || row.decorative) return null;
  const text = runsText(row.content);
  const prefixWidth = runsWidth(row.prefix);
  const from =
    rowIndex === start.row ? columnToOffset(text, Math.max(0, start.col - prefixWidth), false) : 0;
  const to =
    rowIndex === end.row
      ? end.col < prefixWidth
        ? 0
        : columnToOffset(text, end.col - prefixWidth, true)
      : text.length;
  return to > from ? { from, to } : null;
}

/**
 * Texto que a pessoa selecionou, como ela leu: sem recuo, bordas nem marcadores, e sem as
 * quebras que só existem por causa da largura da janela.
 */
export function selectedText(rows: readonly Row[], selection: Selection): string {
  const { start, end } = orderSelection(selection);
  let text = "";
  for (let index = start.row; index <= Math.min(end.row, rows.length - 1); index += 1) {
    const row = rows[index];
    if (!row || row.decorative) continue;
    const range = selectedOffsets(row, index, selection);
    if (range) text += runsText(row.content).slice(range.from, range.to);
    if (index < end.row && !row.continues) text += "\n";
  }
  return text.replace(/^\n+|\n+$/g, "");
}
