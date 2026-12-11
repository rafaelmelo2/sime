import { findProduct } from "./catalog.ts";

export type CartLine = Readonly<{ sku: string; quantity: number }>;

/** Soma das linhas do carrinho com o desconto percentual (0 a 100) aplicado. */
export function cartTotal(lines: readonly CartLine[], discountPercent = 0): number {
  let total = 0;
  for (const line of lines) {
    const product = findProduct(line.sku);
    if (!product) throw new Error(`Produto desconhecido: ${line.sku}`);
    total += product.price * line.quantity;
  }
  const discounted = total - discountPercent;
  return Math.round(discounted * 100) / 100;
}
