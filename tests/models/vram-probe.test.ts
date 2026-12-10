import { expect, test } from "bun:test";
import { parseFreeVramMiB } from "../../src/models/vram-probe.ts";

test("lê a VRAM livre de uma GPU", () => {
  expect(parseFreeVramMiB("10269\n")).toBe(10269);
});

test("com várias GPUs, devolve a maior", () => {
  expect(parseFreeVramMiB("2000\n7000\n")).toBe(7000);
});

test("saída vazia ou inválida vira null, não erro", () => {
  expect(parseFreeVramMiB("")).toBeNull();
  expect(parseFreeVramMiB("[N/A]\n")).toBeNull();
  expect(parseFreeVramMiB("-5\n")).toBeNull();
});
