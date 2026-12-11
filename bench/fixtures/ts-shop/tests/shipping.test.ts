import { expect, test } from "bun:test";
import { shippingFor } from "../src/shipping/rules.ts";

test("frete por região", () => {
  expect(shippingFor(50, "Norte")).toBe(32);
  expect(shippingFor(50, "Sudeste")).toBe(15);
});

test("frete grátis a partir do limite", () => {
  expect(shippingFor(150, "Norte")).toBe(0);
});
