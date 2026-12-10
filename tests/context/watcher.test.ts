import { expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isEventlessFilesystem, watchWorkspace } from "../../src/context/watcher.ts";
import { makeWorkspace } from "../helpers.ts";

test("polling chama onChange com lista vazia a cada intervalo e para no stop", async () => {
  const calls: string[][] = [];
  const watcher = watchWorkspace({
    root: makeWorkspace(),
    onChange: (paths) => calls.push(paths),
    forcePolling: true,
    pollIntervalMs: 15,
  });
  await Bun.sleep(80);
  watcher.stop();
  const total = calls.length;
  expect(total).toBeGreaterThanOrEqual(2);
  expect(calls.every((paths) => paths.length === 0)).toBe(true);
  await Bun.sleep(50);
  expect(calls.length).toBe(total);
});

test("eventos: agrupa mudanças no debounce e ignora .git e node_modules", async () => {
  const root = makeWorkspace();
  mkdirSync(join(root, "node_modules"));
  mkdirSync(join(root, ".git"));
  const batches: string[][] = [];
  const watcher = watchWorkspace({
    root,
    onChange: (paths) => batches.push(paths),
    debounceMs: 40,
  });
  writeFileSync(join(root, "node_modules", "x.js"), "1");
  writeFileSync(join(root, ".git", "HEAD"), "1");
  writeFileSync(join(root, "a.ts"), "1");
  writeFileSync(join(root, "a.ts"), "2");
  await Bun.sleep(300);
  watcher.stop();
  expect(batches).toEqual([["a.ts"]]);
});

test("só caminhos sob /mnt/ são tratados como sem eventos", () => {
  expect(isEventlessFilesystem("/mnt/c/projeto")).toBe(true);
  expect(isEventlessFilesystem("/home/user/projeto")).toBe(false);
});
