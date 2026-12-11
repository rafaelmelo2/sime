import { Text } from "ink";
import { memo, type ReactNode } from "react";
import { type Row, type Run, type Style, sliceRuns } from "./layout/rows.ts";
import { SELECTION_BACKGROUND, SELECTION_FOREGROUND } from "./theme.ts";

export type Highlight = Readonly<{ from: number; to: number }> | null;

const SELECTED: Style = { backgroundColor: SELECTION_BACKGROUND, color: SELECTION_FOREGROUND };

/** Pinta de seleção o trecho [from, to) do conteúdo (offsets de string). */
export function highlightRuns(runs: readonly Run[], highlight: Highlight): Run[] {
  if (!highlight) return [...runs];
  const result: Run[] = [];
  let offset = 0;
  for (const run of runs) {
    const end = offset + run.text.length;
    const from = Math.min(Math.max(highlight.from - offset, 0), run.text.length);
    const to = Math.min(Math.max(highlight.to - offset, 0), run.text.length);
    const pieces: Run[] = [
      { ...run, text: run.text.slice(0, from) },
      { text: run.text.slice(from, to), style: { ...run.style, ...SELECTED } },
      { ...run, text: run.text.slice(to) },
    ];
    result.push(...pieces.filter((piece) => piece.text !== ""));
    offset = end;
  }
  return result;
}

function styleProps(style: Style | undefined) {
  if (!style) return {};
  return {
    color: style.color,
    backgroundColor: style.backgroundColor,
    bold: style.bold,
    dimColor: style.dim,
    italic: style.italic,
    underline: style.underline,
    inverse: style.inverse,
  };
}

type RowLineProps = Readonly<{ row: Row; columns: number; highlight: Highlight }>;

function RowLineView({ row, columns, highlight }: RowLineProps): ReactNode {
  const runs = sliceRuns(
    [...row.prefix, ...highlightRuns(row.content, highlight), ...(row.suffix ?? [])],
    0,
    columns,
  );
  if (runs.length === 0) return <Text> </Text>;
  return (
    <Text wrap="truncate">
      {runs.map((run, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: os pedaços da linha não têm identidade própria
        <Text key={index} {...styleProps(run.style)}>
          {run.text}
        </Text>
      ))}
    </Text>
  );
}

function sameProps(a: RowLineProps, b: RowLineProps): boolean {
  return (
    a.row === b.row &&
    a.columns === b.columns &&
    a.highlight?.from === b.highlight?.from &&
    a.highlight?.to === b.highlight?.to
  );
}

/** Uma linha da tela; só redesenha quando a linha, a largura ou a seleção mudam. */
export const RowLine = memo(RowLineView, sameProps);
