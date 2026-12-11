import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { resolveSimePaths, type SimePaths } from "../../src/config/paths.ts";
import type { SimeConfig } from "../../src/config/schema.ts";
import {
  loadConfig,
  loadCredentials,
  saveConfig,
  saveCredentials,
} from "../../src/config/store.ts";

let home: string;
let paths: SimePaths;

const config: SimeConfig = {
  version: 1,
  runtime: { build: "b13146", variant: "cpu", serverBinary: "/x/llama-server" },
  localModel: {
    id: "qwen3.5-4b",
    file: "m.gguf",
    contextTokens: 16384,
    gpuLayers: 0,
    idleUnloadSeconds: 30,
    parallelSlots: 1,
  },
  remote: { provider: "anthropic", model: "claude-opus-5-5", effort: "high", consent: "ask" },
  permissions: { extraReadRoots: [] },
};

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), "sime-store-"));
  paths = resolveSimePaths({ SIME_HOME: home });
});
afterEach(() => rm(home, { recursive: true, force: true }));

test("loadConfig devolve undefined quando não existe", async () => {
  expect(await loadConfig(paths)).toBeUndefined();
});

test("saveConfig e loadConfig fazem round trip", async () => {
  await saveConfig(paths, config);
  expect(await loadConfig(paths)).toEqual(config);
});

test("loadConfig com conteúdo inválido dá erro claro", async () => {
  await saveConfig(paths, config);
  await writeFile(paths.configFile, JSON.stringify({ version: 2 }));
  await expect(loadConfig(paths)).rejects.toThrow("Config inválida");
});

test("credencial é gravada com 0600, mesmo sobrescrevendo arquivo mais aberto", async () => {
  await saveCredentials(paths, { anthropicApiKey: "k1" });
  await writeFile(paths.credentialsFile, "{}", { mode: 0o644 });
  await saveCredentials(paths, { anthropicApiKey: "k2" });
  expect((await stat(paths.credentialsFile)).mode & 0o777).toBe(0o600);
  expect(await loadCredentials(paths, {})).toEqual({ anthropicApiKey: "k2" });
});

test("variável de ambiente tem precedência sobre o arquivo", async () => {
  await saveCredentials(paths, { anthropicApiKey: "file" });
  const found = await loadCredentials(paths, { ANTHROPIC_API_KEY: "env" });
  expect(found?.anthropicApiKey).toBe("env");
});

test("sem arquivo nem variável, credencial é undefined", async () => {
  expect(await loadCredentials(paths, {})).toBeUndefined();
});

test("config anterior à Fase 4 continua válida: effort high e consent ask por padrão", async () => {
  const { effort: _effort, consent: _consent, ...oldRemote } = config.remote;
  await saveConfig(paths, config);
  await writeFile(paths.configFile, JSON.stringify({ ...config, remote: oldRemote }));
  const loaded = await loadConfig(paths);
  expect(loaded?.remote).toMatchObject({ effort: "high", consent: "ask" });
});
