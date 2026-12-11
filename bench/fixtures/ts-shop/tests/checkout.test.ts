import { expect, test } from "bun:test";
import { checkout } from "../src/orders/checkout.ts";

test("recibo traz o total com imposto", () => {
  const receipt = checkout([{ sku: "CHV-02", quantity: 2 }], "Sudeste");
  expect(receipt).toContain("Total: R$ 47,52");
});

test("carrinho vazio é recusado", () => {
  expect(() => checkout([], "Sul")).toThrow("Carrinho vazio");
});
