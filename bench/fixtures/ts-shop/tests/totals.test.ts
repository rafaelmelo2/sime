import { expect, test } from "bun:test";
import { computeTotal, withTax } from "../src/billing/totals.ts";

test("imposto de 8%", () => {
  expect(withTax(100)).toBe(108);
});

test("pedido pequeno paga frete da região", () => {
  const total = computeTotal([{ sku: "PNC-04", quantity: 1 }], "Sul");
  expect(total).toEqual({ subtotal: 12, shipping: 18, total: 32.4 });
});

test("pedido grande tem frete grátis", () => {
  const total = computeTotal([{ sku: "TNT-03", quantity: 2 }], "Norte");
  expect(total.shipping).toBe(0);
});
