import { computeTotal } from "../billing/totals.ts";
import type { CartLine } from "../cart.ts";
import { reserveStock } from "../inventory.ts";
import { formatReceipt } from "../receipt.ts";
import type { Region } from "../shipping/rules.ts";

/** Fecha o pedido: reserva o estoque, calcula o total e devolve o recibo. */
export function checkout(lines: readonly CartLine[], region: Region): string {
  if (lines.length === 0) throw new Error("Carrinho vazio");
  reserveStock(lines);
  const totals = computeTotal(lines, region);
  return formatReceipt(lines, totals);
}
