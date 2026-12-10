import { expect, test } from "bun:test";
import { parseNvidiaSmiCsv } from "../../src/setup/hardware.ts";

test("parseia uma e várias GPUs", () => {
  const csv = "NVIDIA GeForce RTX 3060, 12288, 595.95\nNVIDIA T4, 15360, 550.54\n";
  expect(parseNvidiaSmiCsv(csv)).toEqual([
    { name: "NVIDIA GeForce RTX 3060", vramMiB: 12288, driverVersion: "595.95" },
    { name: "NVIDIA T4", vramMiB: 15360, driverVersion: "550.54" },
  ]);
});

test("saída vazia vira lista vazia", () => {
  expect(parseNvidiaSmiCsv("\n")).toEqual([]);
});

test("nome com vírgula é preservado", () => {
  expect(parseNvidiaSmiCsv("Card, Pro, 8192, 570.0")[0]?.name).toBe("Card, Pro");
});

test("linha inválida falha dizendo o esperado", () => {
  expect(() => parseNvidiaSmiCsv("lixo")).toThrow("Esperado");
});
