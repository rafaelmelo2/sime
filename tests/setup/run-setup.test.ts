import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { resolveSimePaths, type SimePaths } from "../../src/config/paths.ts";
import { loadConfig, loadCredentials } from "../../src/config/store.ts";
import type { HardwareInfo } from "../../src/setup/hardware.ts";
import { runSetup, type SetupDeps } from "../../src/setup/run-setup.ts";
import { loadSetupState, saveSetupState } from "../../src/setup/setup-state.ts";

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
    ensureVectorExtension: async () => {
      count("vector");
      return "/fake/vec0.so";
    },
    ensureBrowser: async () => {
      count("browser");
      return "ready";
    },
    ...overrides,
  };
}

const request = (
  smokeTest: () => Promise<void>,
  deps: SetupDeps,
  model?: string,
  strongModel?: string,
) => ({
  paths,
  env: {},
  options: { model, strongModel },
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

test("antes de baixar, lista as pastas reais (com SIME_HOME) e o tamanho de cada coisa", async () => {
  await runSetup(request(async () => {}, makeDeps()));
  const planStart = lines.indexOf("O sime vai usar estas pastas:");
  const firstInstall = lines.findIndex((line) => line.startsWith("Instalando llama.cpp"));
  expect(planStart).toBeGreaterThan(-1);
  expect(planStart).toBeLessThan(firstInstall);
  const plan = lines.slice(planStart, firstInstall).join("\n");
  expect(plan).toContain(join(home, "models", "Qwen3.5-9B-Q4_K_M.gguf"));
  expect(plan).toContain(join(home, "runtime", "llama.cpp"));
  expect(plan).toContain(`${paths.config} (poucos KB)`);
});

test("setup grava embedding na config e prepara o banco de conhecimento", async () => {
  const config = await runSetup(request(async () => {}, makeDeps()));
  expect(config.embedding).toEqual({
    id: "qwen3-embedding-0.6b",
    file: "Qwen3-Embedding-0.6B-Q8_0.gguf",
    // 12 GB de VRAM no hardware falso: acima de 4 GB os embeddings vão para a GPU.
    device: "gpu",
  });
  expect(calls.vector).toBe(1);
  expect((await stat(paths.knowledge)).isDirectory()).toBe(true);
  expect((await stat(paths.memory)).isDirectory()).toBe(true);
});

test("setup anterior à Fase 2 regrava a config com o embedding", async () => {
  const deps = makeDeps();
  await runSetup(request(async () => {}, deps));
  const state = await loadSetupState(paths);
  const legacy = state.completed.filter((step) => step !== "embedding" && step !== "knowledge");
  await saveSetupState(paths, { ...state, completed: legacy, embedding: undefined });
  const config = await runSetup(request(async () => {}, deps));
  expect(config.embedding?.id).toBe("qwen3-embedding-0.6b");
  expect((await loadConfig(paths))?.embedding?.id).toBe("qwen3-embedding-0.6b");
});

test("setup feito com regras antigas recalcula janela e embeddings sem refazer o runtime", async () => {
  const sixGiB: HardwareInfo = {
    ...hardware,
    gpus: [{ name: "GTX 1660 SUPER", vramMiB: 6144, driverVersion: "595.95" }],
  };
  const deps = makeDeps({ detectHardware: async () => sixGiB });
  await runSetup(request(async () => {}, deps));
  const state = await loadSetupState(paths);
  // Como ficou a config desta máquina antes do ADR 0008: 64k e gpu-assist, sem rulesVersion.
  const legacyModel = state.localModel && { ...state.localModel, contextTokens: 65_536 };
  const legacyEmbedding = state.embedding && { ...state.embedding, device: "gpu-assist" as const };
  await saveSetupState(paths, {
    ...state,
    rulesVersion: undefined,
    localModel: legacyModel,
    embedding: legacyEmbedding,
  });
  lines = [];
  const config = await runSetup(request(async () => {}, deps));
  expect(config.localModel.contextTokens).toBe(32_768);
  expect(config.embedding?.device).toBe("gpu");
  expect(calls.runtime).toBe(1);
  expect(lines.some((line) => line.startsWith("As regras de janela"))).toBe(true);
  expect((await loadSetupState(paths)).rulesVersion).toBe(2);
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
  expect(calls).toEqual({ runtime: 1, download: 2, vector: 1, browser: 1 });
});

test("--model força o modelo e invalida download anterior", async () => {
  const deps = makeDeps();
  await runSetup(request(async () => {}, deps));
  const config = await runSetup(request(async () => {}, deps, "qwen3.5-4b"));
  expect(config.localModel.id).toBe("qwen3.5-4b");
  expect(calls.download).toBe(3);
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

test("principal 4B com 12 GB baixa o 9B como modelo forte e grava na config", async () => {
  const downloads: string[] = [];
  const deps = makeDeps({ downloadVerified: async (req) => void downloads.push(req.destination) });
  const config = await runSetup(request(async () => {}, deps, "qwen3.5-4b"));
  expect(config.strongLocalModel?.id).toBe("qwen3.5-9b");
  expect(downloads.some((path) => path.endsWith("Qwen3.5-9B-Q4_K_M.gguf"))).toBe(true);
  expect((await loadConfig(paths))?.strongLocalModel?.id).toBe("qwen3.5-9b");
});

test("sem VRAM e sem a flag, não baixa o modelo forte", async () => {
  const small = { ...hardware, gpus: [{ name: "GTX", vramMiB: 4096, driverVersion: "595.95" }] };
  const downloads: string[] = [];
  const deps = makeDeps({
    detectHardware: async () => small,
    downloadVerified: async (req) => void downloads.push(req.destination),
  });
  const config = await runSetup(request(async () => {}, deps));
  expect(config.strongLocalModel).toBeUndefined();
  expect(downloads.some((path) => path.includes("9B"))).toBe(false);
});

test("--strong-model força o 9B mesmo sem VRAM e a etapa é retomável", async () => {
  const small = { ...hardware, gpus: [{ name: "GTX", vramMiB: 4096, driverVersion: "595.95" }] };
  const deps = makeDeps({ detectHardware: async () => small });
  const config = await runSetup(request(async () => {}, deps, undefined, "qwen3.5-9b"));
  expect(config.strongLocalModel?.id).toBe("qwen3.5-9b");
  const before = calls.download;
  await runSetup(request(async () => {}, deps, undefined, "qwen3.5-9b"));
  expect(calls.download).toBe(before);
});

test("navegador: pronto conclui a etapa; faltando biblioteca não derruba o setup e tenta de novo", async () => {
  const missing = makeDeps({ ensureBrowser: async () => "missing-libraries" });
  const config = await runSetup(request(async () => {}, missing));
  expect(config.localModel.id).toBe("qwen3.5-9b");
  expect((await loadSetupState(paths)).completed).not.toContain("browser");
  await runSetup(request(async () => {}, makeDeps()));
  expect(calls.browser).toBe(1);
  expect((await loadSetupState(paths)).completed).toContain("browser");
  await runSetup(request(async () => {}, makeDeps()));
  expect(calls.browser).toBe(1);
});

test("--no-browser pula a etapa sem marcar como concluída", async () => {
  await runSetup({ ...request(async () => {}, makeDeps()), options: { noBrowser: true } });
  expect(calls.browser).toBeUndefined();
  expect(lines.some((line) => line.includes("--no-browser"))).toBe(true);
  expect((await loadSetupState(paths)).completed).not.toContain("browser");
});
