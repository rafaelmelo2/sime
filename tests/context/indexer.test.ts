import { expect, test } from "bun:test";
import { rmSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createCodeParser } from "../../src/context/code-parser.ts";
import { embedPendingChunks, indexWorkspace } from "../../src/context/indexer.ts";
import type { Embedder } from "../../src/context/types.ts";
import { makeWorkspace } from "../helpers.ts";
import { openTestStore, TEST_DIMENSIONS } from "./knowledge-fixtures.ts";

const parser = createCodeParser();

function setup() {
  const workspace = makeWorkspace();
  writeFileSync(join(workspace, "a.ts"), "export function alpha() { return beta(); }\n");
  writeFileSync(join(workspace, "b.ts"), "export function beta() { return 1; }\n");
  writeFileSync(join(workspace, "notes.md"), "# Notas\n\nTexto de exemplo.\n");
  return { workspace, store: openTestStore() };
}

test("indexação incremental: primeira vez, sem mudança, edição e remoção", async () => {
  const { workspace, store } = setup();
  const run = () => indexWorkspace({ store, parser, workspaceRoot: workspace });

  const first = await run();
  expect(first).toMatchObject({ scanned: 3, updated: 3, removed: 0, failed: [] });

  expect((await run()).updated).toBe(0);

  writeFileSync(join(workspace, "b.ts"), "export function beta() { return 2; }\n");
  expect(await run()).toMatchObject({ updated: 1, removed: 0 });

  rmSync(join(workspace, "notes.md"));
  expect(await run()).toMatchObject({ scanned: 2, updated: 0, removed: 1 });
  expect(store.listFiles().map((file) => file.path)).toEqual(["a.ts", "b.ts"]);
});

test("mtime mudou mas o conteúdo é igual: só atualiza o estado, sem reextrair", async () => {
  const { workspace, store } = setup();
  await indexWorkspace({ store, parser, workspaceRoot: workspace });
  utimesSync(join(workspace, "a.ts"), 5, 5);

  expect((await indexWorkspace({ store, parser, workspaceRoot: workspace })).updated).toBe(0);
  expect(store.getFileStates().get("a.ts")?.mtimeMs).toBe(5000);
  // Se o estado não fosse gravado, a próxima rodada voltaria a calcular o hash.
  expect((await indexWorkspace({ store, parser, workspaceRoot: workspace })).updated).toBe(0);
});

test("arquivo com erro vai para failed e não para os demais", async () => {
  const { workspace, store } = setup();
  writeFileSync(join(workspace, "broken.pdf"), "isto não é um PDF");

  const report = await indexWorkspace({ store, parser, workspaceRoot: workspace });

  expect(report.updated).toBe(3);
  expect(report.failed).toHaveLength(1);
  expect(report.failed[0]?.path).toBe("broken.pdf");
  expect(report.failed[0]?.reason).toContain("broken.pdf");
});

test("sinal abortado interrompe a indexação", async () => {
  const { workspace, store } = setup();
  const controller = new AbortController();
  controller.abort();
  await expect(
    indexWorkspace({ store, parser, workspaceRoot: workspace, signal: controller.signal }),
  ).rejects.toThrow();
});

test("embedPendingChunks preenche todos os vetores em lotes", async () => {
  const { workspace, store } = setup();
  await indexWorkspace({ store, parser, workspaceRoot: workspace });
  const calls: number[] = [];
  const embedder: Embedder = {
    dimensions: TEST_DIMENSIONS,
    embedDocuments: async (texts) => {
      calls.push(texts.length);
      return texts.map(() => Float32Array.of(1, 0, 0, 0));
    },
    embedQuery: async () => Float32Array.of(1, 0, 0, 0),
  };

  const embedded = await embedPendingChunks({ store, embedder });

  const stats = store.getStats();
  expect(embedded).toBe(stats.chunks);
  expect(stats.vectors).toBe(stats.chunks);
  expect(store.chunkIdsMissingVectors(10)).toEqual([]);
  expect(calls.length).toBeGreaterThan(0);
});
