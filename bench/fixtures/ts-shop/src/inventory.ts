import type { CartLine } from "./cart.ts";

export class OutOfStockError extends Error {}

const stock = new Map<string, number>([
  ["MRT-01", 12],
  ["CHV-02", 40],
  ["TNT-03", 5],
  ["PNC-04", 30],
]);

/** Baixa o estoque de todas as linhas ou de nenhuma. */
export function reserveStock(lines: readonly CartLine[]): void {
  for (const line of lines) {
    const available = stock.get(line.sku) ?? 0;
    if (available < line.quantity) throw new OutOfStockError(`Sem estoque para ${line.sku}`);
  }
  for (const line of lines) stock.set(line.sku, (stock.get(line.sku) ?? 0) - line.quantity);
}

export function stockOf(sku: string): number {
  return stock.get(sku) ?? 0;
}
