/**
 * Terminal mínimo para testes: aplica a saída crua (texto + escapes que o Ink usa) numa grade
 * e conta rolagens e limpezas de tela. Serve para provar onde o cursor desenha cada linha,
 * coisa que o quadro lógico do ink-testing-library não mostra.
 */
const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });

export type VtScreen = {
  feed: (data: string) => void;
  lines: () => string[];
  scrolls: number;
  clears: number;
  cursor: () => { row: number; col: number };
};

export function createVtScreen(rows: number, columns: number): VtScreen {
  let grid: string[][] = Array.from({ length: rows }, () => Array(columns).fill(" "));
  let row = 0;
  let col = 0;
  const screen: VtScreen = {
    scrolls: 0,
    clears: 0,
    feed,
    lines: () => grid.map((line) => line.join("").replace(/\s+$/, "")),
    cursor: () => ({ row, col }),
  };
  const blank = () => Array(columns).fill(" ");
  const clampRow = (value: number) => Math.min(Math.max(value, 0), rows - 1);
  const lineFeed = () => {
    if (row === rows - 1) {
      grid = [...grid.slice(1), blank()];
      screen.scrolls += 1;
    } else row += 1;
  };

  function csi(params: string, final: string): void {
    const numbers = params
      .replace(/^\?/, "")
      .split(";")
      .map((part) => Number(part) || 0);
    const n = Math.max(1, numbers[0] ?? 1);
    if (params.startsWith("?")) return;
    switch (final) {
      case "A":
        row = clampRow(row - n);
        break;
      case "B":
        row = clampRow(row + n);
        break;
      case "C":
        col = Math.min(col + n, columns - 1);
        break;
      case "D":
        col = Math.max(col - n, 0);
        break;
      case "E":
        row = clampRow(row + n);
        col = 0;
        break;
      case "F":
        row = clampRow(row - n);
        col = 0;
        break;
      case "G":
        col = Math.min(Math.max(n - 1, 0), columns - 1);
        break;
      case "H":
        row = clampRow((numbers[0] || 1) - 1);
        col = Math.max((numbers[1] || 1) - 1, 0);
        break;
      case "J":
        if ((numbers[0] ?? 0) >= 2) {
          grid = Array.from({ length: rows }, blank);
          screen.clears += 1;
        }
        break;
      case "K": {
        const mode = numbers[0] ?? 0;
        const line = grid[row] ?? blank();
        for (let index = 0; index < columns; index += 1) {
          if (mode === 2 || (mode === 0 && index >= col) || (mode === 1 && index <= col))
            line[index] = " ";
        }
        break;
      }
      default:
        break;
    }
  }

  function put(char: string): void {
    const width = Math.max(Bun.stringWidth(char), 1);
    if (col + width > columns) {
      col = 0;
      lineFeed();
    }
    const line = grid[row] ?? blank();
    line[col] = char;
    for (let extra = 1; extra < width; extra += 1) line[col + extra] = "";
    col += width;
  }

  function feed(data: string): void {
    let index = 0;
    while (index < data.length) {
      const char = data[index] ?? "";
      if (char === "\x1b") {
        const next = data[index + 1];
        if (next === "[") {
          // biome-ignore lint/suspicious/noControlCharactersInRegex: sequências do terminal começam com ESC
          const match = /^\x1b\[([?\d;]*)([A-Za-z])/.exec(data.slice(index));
          if (match) {
            csi(match[1] ?? "", match[2] ?? "");
            index += match[0].length;
            continue;
          }
        }
        if (next === "]" || next === "P") {
          // biome-ignore lint/suspicious/noControlCharactersInRegex: OSC termina em BEL ou ESC \\
          const end = data.slice(index).search(/\x07|\x1b\\/);
          index += end < 0 ? data.length : end + (data[index + end] === "\x07" ? 1 : 2);
          continue;
        }
        index += 2;
        continue;
      }
      if (char === "\r") col = 0;
      else if (char === "\n") {
        col = 0;
        lineFeed();
      } else {
        const piece =
          segmenter
            .segment(data.slice(index, index + 8))
            [Symbol.iterator]()
            .next().value?.segment ?? char;
        put(piece);
        index += piece.length;
        continue;
      }
      index += 1;
    }
  }
  return screen;
}
