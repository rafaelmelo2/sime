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

const byName = (checks: { name: string; ok: boolean }[], name: string) =>
  checks.find((check) => check.name === name);

test("sem setup, tudo que depende de config falha com orientação", async () => {
  const checks = await runDoctor(paths, {});
  expect(byName(checks, "Config válida")?.ok).toBe(false);
  expect(byName(checks, "Binário llama-server")?.ok).toBe(false);
  expect(byName(checks, "Credencial da Anthropic")?.ok).toBe(false);
});

test("com binário, modelo e credencial presentes, essas checagens passam", async () => {
  const binary = join(home, "llama-server");
  await writeFile(binary, "#!/bin/sh\n");
  await chmod(binary, 0o755);
  await mkdir(paths.models, { recursive: true });
  await writeFile(join(paths.models, "m.gguf"), "x");
  await saveConfig(paths, {
    version: 1,
    runtime: { build: "b13146", variant: "cpu", serverBinary: binary },
    localModel: { id: "qwen3.5-4b", file: "m.gguf", contextTokens: 16384, gpuLayers: 0 },
    remote: { provider: "anthropic", model: "claude-opus-5-5" },
    permissions: { extraReadRoots: [] },
  });
  await saveCredentials(paths, { anthropicApiKey: "segredo" });
  const checks = await runDoctor(paths, {});
  for (const name of ["Config válida", "Binário llama-server", "Modelo local"]) {
    expect(byName(checks, name)?.ok).toBe(true);
  }
  const credential = checks.find((check) => check.name === "Credencial da Anthropic");
  expect(credential?.ok).toBe(true);
  expect(credential?.detail).not.toContain("segredo");
});
