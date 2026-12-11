import { afterEach, beforeEach, expect, test } from "bun:test";
import { chmod, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { resolveSimePaths, type SimePaths } from "../../src/config/paths.ts";
import { saveConfig, saveCredentials } from "../../src/config/store.ts";
import { runDoctor } from "../../src/setup/doctor.ts";

let home: string;
let paths: SimePaths;

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), "sime-doctor-"));
  paths = resolveSimePaths({ SIME_HOME: home });
});
afterEach(() => rm(home, { recursive: true, force: true }));

const byName = (checks: { name: string; ok: boolean; detail: string }[], name: string) =>
  checks.find((check) => check.name === name);

test("sem setup, tudo que depende de config falha com orientação", async () => {
  const checks = await runDoctor(paths, {});
  expect(byName(checks, "Config válida")?.ok).toBe(false);
  expect(byName(checks, "Binário llama-server")?.ok).toBe(false);
  expect(byName(checks, "Credencial da Anthropic")?.ok).toBe(false);
  expect(byName(checks, "Modelo de embedding")?.ok).toBe(false);
});

test("config antiga sem embedding é válida, mas o doctor avisa", async () => {
  await saveConfig(paths, {
    version: 1,
    runtime: { build: "b13146", variant: "cpu", serverBinary: "/x" },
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
  });
  const checks = await runDoctor(paths, {});
  expect(byName(checks, "Config válida")?.ok).toBe(true);
  expect(byName(checks, "Modelo de embedding")?.detail).toContain("sime setup");
});

test("com binário, modelo e credencial presentes, essas checagens passam", async () => {
  const binary = join(home, "llama-server");
  await writeFile(binary, "#!/bin/sh\n");
  await chmod(binary, 0o755);
  await mkdir(paths.models, { recursive: true });
  await writeFile(join(paths.models, "m.gguf"), "x");
  await writeFile(join(paths.models, "e.gguf"), "x");
  await saveConfig(paths, {
    version: 1,
    runtime: { build: "b13146", variant: "cpu", serverBinary: binary },
    localModel: {
      id: "qwen3.5-4b",
      file: "m.gguf",
      contextTokens: 16384,
      gpuLayers: 0,
      idleUnloadSeconds: 30,
      parallelSlots: 1,
    },
    embedding: { id: "qwen3-embedding-0.6b", file: "e.gguf", device: "cpu" },
    remote: { provider: "anthropic", model: "claude-opus-5-5", effort: "high", consent: "ask" },
    permissions: { extraReadRoots: [] },
  });
  await saveCredentials(paths, { anthropicApiKey: "segredo" });
  const checks = await runDoctor(paths, {});
  for (const name of [
    "Config válida",
    "Binário llama-server",
    "Modelo local",
    "Modelo de embedding",
    "Extensão vetorial (sqlite-vec)",
  ]) {
    expect(byName(checks, name)?.ok).toBe(true);
  }
  const credential = checks.find((check) => check.name === "Credencial da Anthropic");
  expect(credential?.ok).toBe(true);
  expect(credential?.detail).not.toContain("segredo");
});

test("doctor mostra o modelo forte configurado e a VRAM livre", async () => {
  await mkdir(paths.models, { recursive: true });
  await writeFile(join(paths.models, "big.gguf"), "x");
  await saveConfig(paths, {
    version: 1,
    runtime: { build: "b13146", variant: "cpu", serverBinary: "/x" },
    localModel: {
      id: "qwen3.5-4b",
      file: "m.gguf",
      contextTokens: 16384,
      gpuLayers: 0,
      idleUnloadSeconds: 30,
      parallelSlots: 1,
    },
    strongLocalModel: { id: "qwen3.5-9b", file: "big.gguf", contextTokens: 16384, gpuLayers: -1 },
    remote: { provider: "anthropic", model: "claude-opus-5-5", effort: "high", consent: "ask" },
    permissions: { extraReadRoots: [] },
  });
  const checks = await runDoctor(paths, {});
  expect(byName(checks, "Modelo forte local")?.ok).toBe(true);
  expect(byName(checks, "Modelo forte local")?.detail).toContain("qwen3.5-9b");
  expect(byName(checks, "VRAM livre")).toBeDefined();
});

test("modelo forte ausente no disco falha; não configurado é opcional", async () => {
  await saveConfig(paths, {
    version: 1,
    runtime: { build: "b13146", variant: "cpu", serverBinary: "/x" },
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
  });
  expect(byName(await runDoctor(paths, {}), "Modelo forte local")?.detail).toContain("opcional");
});
