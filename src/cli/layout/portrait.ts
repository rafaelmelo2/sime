import largeHex from "../../../assets/portrait/large.hex" with { type: "text" };
import smallHex from "../../../assets/portrait/small.hex" with { type: "text" };
import type { Run } from "./rows.ts";

/** Pixels em linhas, cada um como cor `#rrggbb`. */
export type PortraitPixels = readonly (readonly string[])[];

const HALF_BLOCK = "▀";
const HEX_DIGITS_PER_PIXEL = 6;

/** Lê o `.hex`: uma linha de pixels por linha do arquivo, 6 dígitos RGB por pixel. */
export function parsePortrait(hex: string): PortraitPixels {
  const lines = hex.split("\n").filter((line) => line.trim() !== "");
  return lines.map((line, index) => {
    const clean = line.trim();
    if (!/^[0-9a-fA-F]+$/.test(clean) || clean.length % HEX_DIGITS_PER_PIXEL !== 0) {
      throw new Error(
        `retrato: linha ${index + 1} inválida (recebido ${clean.length} caracteres, esperado múltiplo de 6 em hex)`,
      );
    }
    const pixels: string[] = [];
    for (let start = 0; start < clean.length; start += HEX_DIGITS_PER_PIXEL) {
      pixels.push(`#${clean.slice(start, start + HEX_DIGITS_PER_PIXEL).toLowerCase()}`);
    }
    return pixels;
  });
}

/**
 * Cada linha do terminal desenha duas linhas de pixels com `▀`: a frente é o pixel de cima
 * e o fundo o de baixo. Linha ímpar no fim fica só com a frente.
 */
export function portraitRows(pixels: PortraitPixels): Run[][] {
  const rows: Run[][] = [];
  for (let top = 0; top < pixels.length; top += 2) {
    const upper = pixels[top] ?? [];
    const lower = pixels[top + 1];
    rows.push(
      upper.map((color, column) => {
        const below = lower?.[column];
        const style = below ? { color, backgroundColor: below } : { color };
        return { text: HALF_BLOCK, style };
      }),
    );
  }
  return rows;
}

export type PortraitSize = "large" | "small";

let cache: Partial<Record<PortraitSize, Run[][]>> = {};

export function portraitFor(size: PortraitSize): Run[][] {
  const cached = cache[size];
  if (cached) return cached;
  const rows = portraitRows(parsePortrait(size === "large" ? largeHex : smallHex));
  cache = { ...cache, [size]: rows };
  return rows;
}

/** Altura (linhas) e largura (colunas) do painel com cada retrato, já com borda e texto. */
const PANEL_NEEDS: Readonly<Record<PortraitSize, { rows: number; columns: number }>> = {
  large: { rows: 32, columns: 90 },
  small: { rows: 26, columns: 76 },
};

/** Retrato que cabe: o painel fica com no máximo `rows - 8` linhas para sobrar a entrada. */
export function choosePortrait(rows: number, columns: number): PortraitSize | null {
  for (const size of ["large", "small"] as const) {
    const need = PANEL_NEEDS[size];
    if (rows >= need.rows && columns >= need.columns) return size;
  }
  return null;
}
