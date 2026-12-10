import { expect, test } from "bun:test";
import { join } from "node:path";
import { openKnowledgeStore } from "../../src/context/knowledge-store.ts";
import { makeWorkspace } from "../helpers.ts";
import {
  makeFile,
  openTestStore,
  SAMPLE_EXTRACTED,
  TEST_DIMENSIONS,
} from "./knowledge-fixtures.ts";

test("replaceFile é idempotente e não duplica chunks, símbolos ou arestas", () => {
  const store = openTestStore();
  store.replaceFile(makeFile("a.ts"), "h1", SAMPLE_EXTRACTED);
  store.replaceFile(makeFile("a.ts"), "h1", SAMPLE_EXTRACTED);
  const stats = store.getStats();
  expect(stats).toMatchObject({ chunks: 2, symbols: 2, edges: 2, filesByKind: { code: 1 } });
  expect(store.searchFts("parseConfig", 10).length).toBe(2);
  store.close();
});

test("FTS acha parseConfig pela consulta 'config parse' e consulta vazia dá []", () => {
  const store = openTestStore();
  store.replaceFile(makeFile("a.ts"), "h1", SAMPLE_EXTRACTED);
  const matches = store.searchFts("config parse", 10);
  const chunks = store.getChunks(matches.map((m) => m.chunkId));
  expect(chunks[0]?.title).toBe("parseConfig");
  expect(store.searchFts("   ", 10)).toEqual([]);
  store.close();
});

test("removeFiles apaga chunks, FTS e vetores", () => {
  const store = openTestStore();
  store.replaceFile(makeFile("a.ts"), "h1", SAMPLE_EXTRACTED);
  const ids = store.chunkIdsMissingVectors(10);
  store.saveVectors(ids.map((chunkId) => ({ chunkId, vector: Float32Array.of(1, 0, 0, 0) })));
  expect(store.getStats().vectors).toBe(2);
  store.removeFiles(["a.ts"]);
  expect(store.getStats()).toMatchObject({ chunks: 0, symbols: 0, edges: 0, vectors: 0 });
  expect(store.searchFts("parseConfig", 10)).toEqual([]);
  store.close();
});

test("vetores: k-NN por cosseno com dimensão 4 e fila de pendentes", () => {
  const store = openTestStore();
  store.replaceFile(makeFile("a.ts"), "h1", SAMPLE_EXTRACTED);
  const [first, second] = store.chunkIdsMissingVectors(10);
  if (first === undefined || second === undefined) throw new Error("esperado 2 chunks");
  store.saveVectors([
    { chunkId: first, vector: Float32Array.of(1, 0, 0, 0) },
    { chunkId: second, vector: Float32Array.of(0, 1, 0, 0) },
  ]);
  expect(store.chunkIdsMissingVectors(10)).toEqual([]);
  const nearest = store.searchVectors(Float32Array.of(0.9, 0.1, 0, 0), 2);
  expect(nearest.map((m) => m.chunkId)).toEqual([first, second]);
  expect(nearest[0]?.distance).toBeLessThan(nearest[1]?.distance ?? 0);
  store.close();
});

test("dimensão diferente na reabertura falha dizendo esperado e encontrado", () => {
  const dir = makeWorkspace();
  openTestStore(false, dir).close();
  expect(() => openKnowledgeStore({ dbPath: join(dir, "knowledge.db"), dimensions: 8 })).toThrow(
    /4 dimensões; esperado 8/,
  );
  expect(TEST_DIMENSIONS).toBe(4);
});

test("sem extensão o índice abre, sem suporte a vetor", () => {
  const store = openTestStore(false);
  expect(store.hasVectorSupport()).toBe(false);
  expect(() => store.searchVectors(Float32Array.of(1, 0, 0, 0), 1)).toThrow(/sqlite-vec/);
  store.close();
});

test("findSymbols: nome exato antes de LIKE, sem diferenciar maiúsculas", () => {
  const store = openTestStore();
  store.replaceFile(makeFile("a.ts"), "h1", {
    ...SAMPLE_EXTRACTED,
    symbols: [
      ...SAMPLE_EXTRACTED.symbols,
      {
        name: "parseConfigFile",
        qualifiedName: "parseConfigFile",
        kind: "function",
        startLine: 9,
        endLine: 9,
      },
    ],
  });
  const found = store.findSymbols("PARSECONFIG", 10);
  expect(found.map((s) => s.name)).toEqual(["parseConfig", "parseConfigFile"]);
  expect(store.findSymbols("100%", 10)).toEqual([]);
  store.close();
});

test("findCallers, findCallees e getSymbolChunkId", () => {
  const store = openTestStore();
  store.replaceFile(makeFile("a.ts"), "h1", SAMPLE_EXTRACTED);
  const callers = store.findCallers("parseConfig", 10);
  expect(callers).toEqual([{ path: "a.ts", line: 6, fromQualifiedName: "loadSettings" }]);
  expect(store.findCallees("a.ts", "loadSettings")).toEqual([
    { targetName: "parseConfig", line: 6 },
  ]);
  const byTitle = store.getSymbolChunkId({ path: "a.ts", qualifiedName: "loadSettings", line: 1 });
  expect(store.getChunks([byTitle ?? -1])[0]?.title).toBe("loadSettings");
  const byLine = store.getSymbolChunkId({ path: "a.ts", line: 2 });
  expect(store.getChunks([byLine ?? -1])[0]?.title).toBe("parseConfig");
  store.close();
});

test("getFileStates devolve hash, mtime e tamanho", () => {
  const store = openTestStore();
  store.replaceFile(makeFile("a.ts", 5, 77), "h9", SAMPLE_EXTRACTED);
  expect(store.getFileStates().get("a.ts")).toEqual({ hash: "h9", mtimeMs: 5, sizeBytes: 77 });
  store.close();
});
