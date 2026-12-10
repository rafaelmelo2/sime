import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { resolveSimePaths, type SimePaths } from "../../src/config/paths.ts";
import { loadConfig, loadCredentials } from "../../src/config/store.ts";
import type { HardwareInfo } from "../../src/setup/hardware.ts";
import { runSetup, type SetupDeps } from "../../src/setup/run-setup.ts";
import { loadSetupState } from "../../src/setup/setup-state.ts";

let home: string;
let paths: SimePaths;
let calls: Record<string, number>;
let lines: string[];

const hardware: HardwareInfo = {
  os: "linux",
  isWsl: true,
  cpuModel: "cpu",
  cpuCores: 8,
  ramBytes: 16 * 1024 ** 3,
  freeDiskBytes: 100 * 1024 ** 3,
  gpus: [{ name: "RTX 3060", vramMiB: 12288, driverVersion: "595.95" }],
};

function makeDeps(overrides: Partial<SetupDeps> = {}): SetupDeps {
  const count = (name: string) => {
    calls[name] = (calls[name] ?? 0) + 1;
  };
  return {
    detectHardware: async () => hardware,
    ensureRuntime: async () => {
      count("runtime");
      return "/fake/llama-server";
    },
    downloadVerified: async () => {
      count("download");
    },
    validateAnthropicKey: async (key) => key === "good",
    promptSecret: async () => "good",
    ...overrides,
  };
}

const request = (smokeTest: () => Promise<void>, deps: SetupDeps, model?: string) => ({
  paths,
  env: {},
  options: { model },
  report: (line: string) => lines.push(line),
  smokeTest,
  deps,
});

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), "sime-setup-"));
  paths = resolveSimePaths({ SIME_HOME: home });
  calls = {};
  lines = [];
});
afterEach(() => rm(home, { recursive: true, force: true }));

test("setup completo salva config, credencial 0600 e estado", async () => {
  const config = await runSetup(request(async () => {}, makeDeps()));
  expect(config.localModel.id).toBe("qwen3.5-9b");
  expect(await loadConfig(paths)).toEqual(config);
  expect((await loadCredentials(paths, {}))?.anthropicApiKey).toBe("good");
  expect((await stat(paths.credentialsFile)).mode & 0o777).toBe(0o600);
  expect((await loadSetupState(paths)).completed).toContain("smoke");
});

test("retoma após falha no smoke sem refazer runtime nem download", async () => {
  const deps = makeDeps();
  await expect(
    runSetup(
      request(async () => {
        throw new Error("smoke falhou");
      }, deps),
    ),
  ).rejects.toThrow("smoke falhou");
  await runSetup(request(async () => {}, deps));
  expect(calls).toEqual({ runtime: 1, download: 1 });
});

test("--model força o modelo e invalida download anterior", async () => {
  const deps = makeDeps();
  await runSetup(request(async () => {}, deps));
  const config = await runSetup(request(async () => {}, deps, "qwen3.5-4b"));
  expect(config.localModel.id).toBe("qwen3.5-4b");
  expect(calls.download).toBe(2);
});

test("falha de rede na validação explica e para", async () => {
  const deps = makeDeps({
    validateAnthropicKey: async () => {
      throw new Error("sem rede");
    },
  });
  await expect(runSetup(request(async () => {}, deps))).rejects.toThrow("Verifique a conexão");
  expect(await loadConfig(paths)).toBeUndefined();
});

test("chave inválida pede de novo", async () => {
  const answers = ["bad", "good"];
  const deps = makeDeps({ promptSecret: async () => answers.shift() ?? "" });
  await runSetup(request(async () => {}, deps));
  expect(lines).toContain("Chave inválida ou vazia.");
  expect((await loadCredentials(paths, {}))?.anthropicApiKey).toBe("good");
});
