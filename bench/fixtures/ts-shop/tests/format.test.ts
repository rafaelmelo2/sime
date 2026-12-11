import { expect, test } from "bun:test";
import { formatMoney, padRight } from "../src/format.ts";

test("formata em reais", () => {
  expect(formatMoney(12.5)).toBe("R$ 12,50");
});

test("completa com espaços", () => {
  expect(padRight("ab", 4)).toBe("ab  ");
});
