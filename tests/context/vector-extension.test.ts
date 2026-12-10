import { expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { ensureVectorExtension } from "../../src/context/vector-extension.ts";
import { makeWorkspace } from "../helpers.ts";
import { openTestStore } from "./knowledge-fixtures.ts";

test("ensureVectorExtension copia a vec0.so uma vez e o caminho carrega no SQLite", async () => {
  const runtimeDir = makeWorkspace();
  const path = await ensureVectorExtension(runtimeDir);
  expect(path).toBe(join(runtimeDir, "sqlite-vec-0.1.9", "vec0.so"));
  expect(existsSync(path)).toBe(true);
  expect(await ensureVectorExtension(runtimeDir)).toBe(path);
  const store = openTestStore(false);
  store.close();
});
