import { expect, test } from "bun:test";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createContextEngine, databaseNameFor } from "../../src/context/context-engine.ts";
import type { Embedder } from "../../src/context/types.ts";
import { makeWorkspace } from "../helpers.ts";
import { TEST_DIMENSIONS } from "./knowledge-fixtures.ts";

const fakeEmbedder: Embedder = {
  dimensions: TEST_DIMENSIONS,
  // Só o trecho que implementa o parse fica perto da consulta.
  embedDocuments: async (texts) =>
    texts.map((text) =>
      text.includes("JSON.parse") ? Float32Array.of(1, 0, 0, 0) : Float32Array.of(0, 1, 0, 0),
    ),
  embedQuery: async () => Float32Array.of(1, 0, 0, 0),
};

function makeRepository(): string {
  const root = makeWorkspace();
  mkdirSync(join(root, "src"));
  writeFileSync(
    join(root, "src", "config.ts"),
    "export function parseConfig(raw: string) {\n  return JSON.parse(raw);\n}\n",
  );
  writeFileSync(
    join(root, "src", "settings.ts"),
    "export function loadSettings(text: string) {\n  return parseConfig(text);\n}\n",
  );
  writeFileSync(
    join(root, "src", "main.ts"),
    "export function start() {\n  return loadSettings('{}');\n}\n",
  );
  writeFileSync(join(root, "README.md"), "# Demo\n\nProjeto de demonstração do motor.\n");
  return root;
}

async function openEngine(
  root: string,
  extra: { embedder?: Embedder; onWarning?: (message: string) => void } = {},
) {
  const knowledgeDir = makeWorkspace();
  const vectorPath: string = require("sqlite-vec").getLoadablePath();
  const engine = await createContextEngine({
    workspaceRoot: root,
    knowledgeDir,
    vectorExtensionPath: vectorPath,
    dimensions: TEST_DIMENSIONS,
    watch: "off",
    ...extra,
  });
  return { engine, knowledgeDir };
}

test("motor ponta a ponta: indexa, busca, rastreia chamadas e fecha", async () => {
  const root = makeRepository();
  const { engine, knowledgeDir } = await openEngine(root, { embedder: fakeEmbedder });

  const report = await engine.reindex();
  expect(report).toMatchObject({ scanned: 4, updated: 4, failed: [] });
  expect(engine.stats()).toMatchObject({ isIndexing: false, hasVectorSupport: true });
  expect(engine.stats().vectors).toBe(engine.stats().chunks);

  const outcome = await engine.search("parse config", 5);
  expect(outcome.hits[0]?.chunk.path).toBe("src/config.ts");

  const callers = engine.traceCalls("parseConfig", "callers", 3);
  expect(callers.map((entry) => `${entry.symbol.name}@${entry.depth}`)).toEqual([
    "loadSettings@1",
    "start@2",
  ]);
  const callees = engine.traceCalls("start", "callees", 1);
  expect(callees.map((entry) => entry.symbol.name)).toEqual(["loadSettings"]);

  const context = await engine.assemble("como funciona parse config", 1000);
  expect(context.text).toContain("src/config.ts");
  expect(engine.overview(500)).toContain("Projeto de demonstração");

  await engine.close();
  expect(await Bun.file(join(knowledgeDir, databaseNameFor(root))).exists()).toBe(true);
});

test("reindex concorrente reaproveita a mesma execução e close espera", async () => {
  const root = makeRepository();
  const { engine } = await openEngine(root);

  const first = engine.reindex();
  const second = engine.reindex();
  expect(engine.stats().isIndexing).toBe(true);
  expect(await second).toBe(await first);

  await engine.close();
  await expect(engine.reindex()).rejects.toThrow();
});

test("erro do embedder vira warning e não derruba o índice", async () => {
  const warnings: string[] = [];
  const failing: Embedder = {
    ...fakeEmbedder,
    embedDocuments: async () => {
      throw new Error("servidor fora do ar");
    },
  };
  const { engine } = await openEngine(makeRepository(), {
    embedder: failing,
    onWarning: (message) => warnings.push(message),
  });

  expect((await engine.reindex()).updated).toBe(4);
  expect(warnings[0]).toContain("servidor fora do ar");
  expect(engine.stats().vectors).toBe(0);
  await engine.close();
});

test("com watch auto, a reindexação dispara sozinha pelo watcher", async () => {
  const root = makeRepository();
  const engine = await createContextEngine({
    workspaceRoot: root,
    knowledgeDir: makeWorkspace(),
    dimensions: TEST_DIMENSIONS,
    watch: "auto",
  });
  await engine.reindex();
  rmSync(join(root, "src", "main.ts"));
  await Bun.sleep(1800);
  expect(engine.stats().files.code).toBe(2);
  await engine.close();
});
