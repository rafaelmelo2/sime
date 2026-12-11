import { expect, test } from "bun:test";
import { runParallelCommand } from "../../src/app/parallel-command.ts";
import { resolveSimePaths } from "../../src/config/paths.ts";
import type { SimeConfig } from "../../src/config/schema.ts";
import { loadConfig, saveConfig } from "../../src/config/store.ts";
import { makeWorkspace } from "../helpers.ts";

const config: SimeConfig = {
  version: 1,
  runtime: { build: "b13146", variant: "cuda-12.8", serverBinary: "/x/llama-server" },
  localModel: {
    id: "qwen3.5-4b",
    file: "m.gguf",
    contextTokens: 16384,
    gpuLayers: -1,
    idleUnloadSeconds: 30,
    parallelSlots: 1,
  },
  remote: { provider: "anthropic", model: "claude-opus-5-5", effort: "high", consent: "ask" },
  permissions: { extraReadRoots: [] },
};

async function prepared() {
  const paths = resolveSimePaths({ SIME_HOME: makeWorkspace() });
  await saveConfig(paths, config);
  return paths;
}

const deps = (freeVram: number, chatServerMiB = 0) => ({
  readFreeVram: async () => freeVram,
  readAvailableRam: async () => 16_000,
  chatServerMiB: () => chatServerMiB,
});

test("grava o paralelismo quando a VRAM comporta, contando a do chat que será trocado", async () => {
  const paths = await prepared();
  // 4B a 16k: 3200 + 352 do 2º slot + 512 de folga = 4064 MiB; livres 900 + 3200 do chat atual.
  const message = await runParallelCommand(paths, config, "2", deps(900, 3200));
  expect(message).toContain("2 pedidos ao mesmo tempo");
  expect((await loadConfig(paths))?.localModel.parallelSlots).toBe(2);
});

test("recusa dizendo quanto precisa e quanto há, sem gravar; valor fora da faixa também", async () => {
  const paths = await prepared();
  await expect(runParallelCommand(paths, config, "2", deps(4000))).rejects.toThrow(
    "precisam de 4064 MiB de VRAM",
  );
  expect((await loadConfig(paths))?.localModel.parallelSlots).toBe(1);
  await expect(runParallelCommand(paths, config, "9", deps(99_000))).rejects.toThrow("de 1 a 4");
});
