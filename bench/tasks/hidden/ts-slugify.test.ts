import { expect, test } from "bun:test";
import { slugify } from "../src/format.ts";

test("slug básico", () => {
  expect(slugify("Tinta Branca 3,6 L")).toBe("tinta-branca-3-6-l");
});

test("remove acentos", () => {
  expect(slugify("Ação Elétrica")).toBe("acao-eletrica");
});

test("sem hífens nas pontas nem repetidos", () => {
  expect(slugify("  --Olá,   mundo!!  ")).toBe("ola-mundo");
});
