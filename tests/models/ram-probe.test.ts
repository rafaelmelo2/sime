import { expect, test } from "bun:test";
import { parseMeminfoMiB } from "../../src/models/ram-probe.ts";

const MEMINFO =
  "MemTotal:       32768000 kB\nMemFree:         1000 kB\nMemAvailable:   20971520 kB\n";

test("lê MemTotal e MemAvailable em MiB", () => {
  expect(parseMeminfoMiB(MEMINFO, "MemTotal")).toBe(32_000);
  expect(parseMeminfoMiB(MEMINFO, "MemAvailable")).toBe(20_480);
});

test("campo ausente devolve null", () => {
  expect(parseMeminfoMiB("MemTotal: 1024 kB\n", "MemAvailable")).toBeNull();
  expect(parseMeminfoMiB("", "MemTotal")).toBeNull();
});
