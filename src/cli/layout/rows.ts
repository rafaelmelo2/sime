/**
 * Modelo de linhas da tela cheia. Cada linha da tela é um `Row` já quebrado na largura:
 * `prefix` e `suffix` são decoração (recuo, marcador, borda, retrato) e nunca entram na cópia;
 * `content` é o texto lógico. `continues` marca quebra suave: a próxima linha continua a mesma
 * linha lógica, então a cópia junta as duas sem `\n`.
 */
export type Style = Readonly<{
  color?: string;
  backgroundColor?: string;
  bold?: boolean;
  dim?: boolean;
  italic?: boolean;
  underline?: boolean;
  inverse?: boolean;
}>;

export type Run = Readonly<{ text: string; style?: Style }>;

export type Row = Readonly<{
  prefix: readonly Run[];
  content: readonly Run[];
  suffix?: readonly Run[];
  continues: boolean;
  /** Linha só de enfeite (borda, retrato, rótulo de linguagem): a cópia pula. */
  decorative?: boolean;
}>;

const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });
const TAB_AS_SPACES = "    ";

export function graphemes(text: string): string[] {
  return Array.from(segmenter.segment(text), (part) => part.segment);
}

export function textWidth(text: string): number {
  return Bun.stringWidth(text);
}

export function runsText(runs: readonly Run[]): string {
  return runs.map((run) => run.text).join("");
}

export function runsWidth(runs: readonly Run[]): number {
  return runs.reduce((total, run) => total + textWidth(run.text), 0);
}

export const EMPTY_ROW: Row = { prefix: [], content: [], continues: false };

export function decorativeRow(prefix: readonly Run[]): Row {
  return { prefix, content: [], continues: false, decorative: true };
}

type Cell = Readonly<{ text: string; width: number; style: Style | undefined }>;

function toCells(runs: readonly Run[]): Cell[] {
  const cells: Cell[] = [];
  for (const run of runs) {
    for (const piece of graphemes(run.text.replaceAll("\t", TAB_AS_SPACES))) {
      cells.push({ text: piece, width: textWidth(piece), style: run.style });
    }
  }
  return cells;
}

function toRuns(cells: readonly Cell[]): Run[] {
  const runs: Array<{ text: string; style?: Style }> = [];
  for (const cell of cells) {
    const last = runs.at(-1);
    if (last && last.style === cell.style) last.text += cell.text;
    else runs.push(cell.style ? { text: cell.text, style: cell.style } : { text: cell.text });
  }
  return runs;
}

/** Separa as células em palavras e grupos de espaço, mantendo o estilo de cada uma. */
function tokenize(cells: readonly Cell[]): Cell[][] {
  const tokens: Cell[][] = [];
  for (const cell of cells) {
    const last = tokens.at(-1);
    const isSpace = cell.text === " ";
    if (last && (last[0]?.text === " ") === isSpace) last.push(cell);
    else tokens.push([cell]);
  }
  return tokens;
}

function cellsWidth(cells: readonly Cell[]): number {
  return cells.reduce((total, cell) => total + cell.width, 0);
}

export type WrappedLine = Readonly<{ runs: readonly Run[]; continues: boolean }>;

/** Quebra uma linha lógica (sem `\n`) por palavra; palavra maior que a largura é cortada. */
function wrapLogicalLine(cells: readonly Cell[], width: number): WrappedLine[] {
  const lines: Cell[][] = [[]];
  let used = 0;
  const current = () => lines.at(-1) ?? [];
  const breakLine = () => {
    lines.push([]);
    used = 0;
  };
  for (const token of tokenize(cells)) {
    const tokenWidth = cellsWidth(token);
    const isSpace = token[0]?.text === " ";
    // Espaço que não cabe fica no fim da linha: some na tela, mas a cópia continua exata.
    if (used + tokenWidth <= width || isSpace) {
      current().push(...token);
      used += tokenWidth;
      continue;
    }
    if (used > 0) breakLine();
    for (const cell of token) {
      if (used + cell.width > width && used > 0) breakLine();
      current().push(cell);
      used += cell.width;
    }
  }
  return lines.map((line, index) => ({ runs: toRuns(line), continues: index < lines.length - 1 }));
}

/** Quebra runs na largura: `\n` é quebra dura, o resto quebra por palavra. */
export function wrapRuns(runs: readonly Run[], width: number): WrappedLine[] {
  const safeWidth = Math.max(1, width);
  const logical: Run[][] = [[]];
  for (const run of runs) {
    const parts = run.text.split("\n");
    parts.forEach((part, index) => {
      if (index > 0) logical.push([]);
      if (part !== "") logical.at(-1)?.push({ ...run, text: part });
    });
  }
  return logical.flatMap((line) => wrapLogicalLine(toCells(line), safeWidth));
}

/** Corta as runs entre as colunas `from` (inclusiva) e `to` (exclusiva) da tela. */
export function sliceRuns(runs: readonly Run[], from: number, to: number): Run[] {
  const kept: Cell[] = [];
  let column = 0;
  for (const cell of toCells(runs)) {
    if (column >= from && column + cell.width <= to) kept.push(cell);
    column += cell.width;
  }
  return toRuns(kept);
}

/** Índice no texto (em graphemes) da coluna da tela; `inclusive` pega o caractere sob a coluna. */
export function columnToOffset(text: string, column: number, inclusive: boolean): number {
  let used = 0;
  let offset = 0;
  for (const piece of graphemes(text)) {
    const width = textWidth(piece);
    if (used + width > column) return inclusive ? offset + piece.length : offset;
    used += width;
    offset += piece.length;
  }
  return offset;
}
