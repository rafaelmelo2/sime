import type { CartLine } from "../cart.ts";
import { type Region, shippingFor } from "../shipping/rules.ts";
import { calcSubtotal } from "./subtotal.ts";

export const TAX_RATE = 0.08;

export type OrderTotal = Readonly<{ subtotal: number; shipping: number; total: number }>;

export function withTax(amount: number, rate = TAX_RATE): number {
  return Math.round(amount * (1 + rate) * 100) / 100;
}

/** Subtotal, mais frete da região, mais imposto sobre a soma. */
export function computeTotal(lines: readonly CartLine[], region: Region): OrderTotal {
  const subtotal = calcSubtotal(lines);
  const shipping = shippingFor(subtotal, region);
  return { subtotal, shipping, total: withTax(subtotal + shipping) };
}
