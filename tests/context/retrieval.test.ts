import { expect, test } from "bun:test";
import { utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { hybridSearch, reciprocalRankFusion } from "../../src/context/retrieval.ts";
import type { Embedder } from "../../src/context/types.ts";
import { makeWorkspace } from "../helpers.ts";
import { makeFile, openTestStore, SAMPLE_EXTRACTED } from "./knowledge-fixtures.ts";

function indexSample(workspace: string, size = 5) {
  const store = openTestStore();
  writeFileSync(join(workspace, "a.ts"), "x".repeat(size));
  utimesSync(join(workspace, "a.ts"), 2, 2);
  store.replaceFile(makeFile("a.ts", 1000, size), "h1", SAMPLE_EXTRACTED);
  return store;
}

test("RRF soma por posição, pesa o grafo menos e lista as fontes", () => {
  const fused = reciprocalRankFusion([
    { source: "fts", ids: [1, 2] },
    { source: "vector", ids: [2, 3] },
    { source: "graph", ids: [3] },
  ]);
  expect(fused.map((e) => e.chunkId)).toEqual([2, 3, 1]);
  expect(fused[0]?.sources).toEqual(["fts", "vector"]);
  expect(fused[0]?.score).toBeCloseTo(1 / 62 + 1 / 61, 10);
  expect(fused[1]?.score).toBeCloseTo(1 / 62 + 0.5 / 61, 10);
});

test("hybridSearch com embedder falso une FTS, vetor e grafo", async () => {
  const workspace = makeWorkspace();
  const store = indexSample(workspace);
  const [first, second] = store.chunkIdsMissingVectors(10);
  store.saveVectors([
    { chunkId: first ?? 0, vector: Float32Array.of(1, 0, 0, 0) },
    { chunkId: second ?? 0, vector: Float32Array.of(0, 1, 0, 0) },
  ]);
  const embedder: Embedder = {
    dimensions: 4,
    embedDocuments: async () => [],
    embedQuery: async () => Float32Array.of(0, 1, 0, 0),
  };
  const { hits, warnings } = await hybridSearch({
    store,
    embedder,
    workspaceRoot: workspace,
    query: "parseConfig",
    limit: 5,
  });
  expect(warnings).toEqual([]);
  expect(hits.length).toBe(2);
  const sources = hits.flatMap((hit) => hit.sources);
  expect(sources).toContain("vector");
  expect(sources).toContain("graph");
  expect(sources).toContain("fts");
  store.close();
});

test("embedder que falha vira aviso e a busca segue com FTS e grafo", async () => {
  const workspace = makeWorkspace();
  const store = indexSample(workspace);
  const embedder: Embedder = {
    dimensions: 4,
    embedDocuments: async () => [],
    embedQuery: async () => {
      throw new Error("servidor caiu");
    },
  };
  const { hits, warnings } = await hybridSearch({
    store,
    embedder,
    workspaceRoot: workspace,
    query: "config parse",
    limit: 5,
  });
  expect(warnings.join()).toContain("servidor caiu");
  expect(hits[0]?.chunk.title).toBe("parseConfig");
  expect(hits.every((hit) => !hit.sources.includes("vector"))).toBe(true);
  store.close();
});

test("isStale: arquivo igual não é stale; mudou ou sumiu é", async () => {
  const workspace = makeWorkspace();
  const store = indexSample(workspace);
  const search = () =>
    hybridSearch({ store, workspaceRoot: workspace, query: "parseConfig", limit: 1 });
  expect((await search()).hits[0]?.isStale).toBe(true); // mtime real difere do gravado (1000)
  const stat = await Bun.file(join(workspace, "a.ts")).stat();
  store.replaceFile(makeFile("a.ts", stat.mtimeMs, 5), "h1", SAMPLE_EXTRACTED);
  expect((await search()).hits[0]?.isStale).toBe(false);
  writeFileSync(join(workspace, "a.ts"), "mudou bastante");
  expect((await search()).hits[0]?.isStale).toBe(true);
  store.close();
});
