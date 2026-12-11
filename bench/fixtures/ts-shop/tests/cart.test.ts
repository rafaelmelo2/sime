import { expect, test } from "bun:test";
import { cartTotal } from "../src/cart.ts";

test("soma sem desconto", () => {
  expect(cartTotal([{ sku: "PNC-04", quantity: 2 }])).toBe(24);
});

test("desconto é percentual", () => {
  expect(cartTotal([{ sku: "TNT-03", quantity: 2 }], 10)).toBe(160.2);
});

test("desconto de 50%", () => {
  expect(cartTotal([{ sku: "PNC-04", quantity: 1 }], 50)).toBe(6);
});
