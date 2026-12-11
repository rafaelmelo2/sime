import type { OrderTotal } from "./billing/totals.ts";
import type { CartLine } from "./cart.ts";
import { formatMoney, padRight } from "./format.ts";

export function formatReceipt(lines: readonly CartLine[], totals: OrderTotal): string {
  const items = lines.map((line) => `${padRight(line.sku, 8)} x${line.quantity}`);
  return [
    ...items,
    `Subtotal: ${formatMoney(totals.subtotal)}`,
    `Frete: ${formatMoney(totals.shipping)}`,
    `Total: ${formatMoney(totals.total)}`,
  ].join("\n");
}
