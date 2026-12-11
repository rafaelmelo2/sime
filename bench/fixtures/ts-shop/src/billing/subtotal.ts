import type { CartLine } from "../cart.ts";
import { findProduct } from "../catalog.ts";

/** Soma preço vezes quantidade, sem frete nem imposto. */
export function calcSubtotal(lines: readonly CartLine[]): number {
  return lines.reduce((sum, line) => {
    const product = findProduct(line.sku);
    if (!product) throw new Error(`Produto desconhecido: ${line.sku}`);
    return sum + product.price * line.quantity;
  }, 0);
}
