import { expect, test } from "bun:test";
import type { LlamaServer, LlamaServerOptions } from "../../src/models/llama-server.ts";
import {
  createModelManager,
  type ModelEvent,
  type ModelManagerOptions,
  type SlotModel,
} from "../../src/models/model-manager.ts";

const primary: SlotModel = {
  file: "small.gguf",
  contextTokens: 16384,
  gpuLayers: -1,
  requiredMiB: 3200,
  totalLayers: 32,
};
const strong: SlotModel = { ...primary, file: "big.gguf", requiredMiB: 7000 };

type Harness = {
  started: LlamaServerOptions[];
  stopped: string[];
  events: ModelEvent[];
  running: number;
  maxRunning: number;
};

function setup(overrides: Partial<ModelManagerOptions> = {}, freeMiB: number | null = 10000) {
  const state: Harness = { started: [], stopped: [], events: [], running: 0, maxRunning: 0 };
  const manager = createModelManager({
    binaryPath: "/bin/llama-server",
    modelsDir: "/models",
    logsDir: "/logs",
    models: { primary, strong },
    onEvent: (event) => state.events.push(event),
    readFreeVram: async () => freeMiB,
    startServer: async (options): Promise<LlamaServer> => {
      state.running++;
      state.maxRunning = Math.max(state.maxRunning, state.running);
      await Bun.sleep(5);
      state.started.push(options);
      const modelId = options.modelPath.split("/").pop()?.replace(".gguf", "") ?? "";
      return {
        baseUrl: `http://127.0.0.1:${state.started.length}`,
        modelId,
        stop: async () => {
          state.running--;
          state.stopped.push(modelId);
        },
      };
    },
    ...overrides,
  });
  return { manager, state };
}

test("acquire do mesmo slot reaproveita o servidor", async () => {
  const { manager, state } = setup();
  const first = await manager.acquire("primary");
  const second = await manager.acquire("primary");
  expect(second).toEqual(first);
  expect(state.started).toHaveLength(1);
  expect(state.started[0]?.role).toBe("chat");
});

test("troca de slot descarrega o atual, emite eventos e sobe o outro", async () => {
  const { manager, state } = setup();
  await manager.acquire("primary");
  const acquired = await manager.acquire("strong");
  expect(acquired.modelId).toBe("big");
  expect(state.events).toEqual([
    { type: "model.loaded", modelId: "small", contextTokens: 16384 },
    { type: "model.unloaded", modelId: "small" },
    { type: "model.loaded", modelId: "big", contextTokens: 16384 },
  ]);
});

test("acquire concorrentes são enfileirados: nunca dois servidores juntos", async () => {
  const { manager, state } = setup();
  await Promise.all([
    manager.acquire("primary"),
    manager.acquire("strong"),
    manager.acquire("primary"),
  ]);
  expect(state.maxRunning).toBe(1);
  expect(state.started).toHaveLength(3);
});

test("gpuLayers -1 usa o plano pela VRAM livre", async () => {
  const { manager, state } = setup({}, 4096);
  await manager.acquire("strong");
  expect(state.started[0]?.gpuLayers).toBe(16);
});

test("gpuLayers fixado na config é respeitado", async () => {
  const { manager, state } = setup({ models: { primary: { ...primary, gpuLayers: 20 } } }, 4096);
  await manager.acquire("primary");
  expect(state.started[0]?.gpuLayers).toBe(20);
});

test("sem NVIDIA (VRAM null) mantém o automático", async () => {
  const { manager, state } = setup({}, null);
  await manager.acquire("primary");
  expect(state.started[0]?.gpuLayers).toBe(-1);
});

test("o slot forte volta ao principal depois da ociosidade", async () => {
  const { manager, state } = setup({ strongIdleMs: 30 });
  await manager.acquire("strong");
  await Bun.sleep(150);
  expect(state.started.map((options) => options.modelPath)).toEqual([
    "/models/big.gguf",
    "/models/small.gguf",
  ]);
  expect(state.stopped).toEqual(["big"]);
  await manager.stop();
});

test("markUsed adia a volta ao principal", async () => {
  const { manager, state } = setup({ strongIdleMs: 60 });
  await manager.acquire("strong");
  for (let i = 0; i < 4; i++) {
    await Bun.sleep(30);
    manager.markUsed();
  }
  expect(state.started).toHaveLength(1);
  await manager.stop();
});

test("stop desliga tudo e um novo acquire sobe de novo", async () => {
  const { manager, state } = setup();
  await manager.acquire("primary");
  await manager.stop();
  expect(state.running).toBe(0);
  await manager.acquire("primary");
  expect(state.started).toHaveLength(2);
  await manager.stop();
});

test("slot forte sem configuração falha dizendo o slot", async () => {
  const { manager } = setup({ models: { primary } });
  expect(manager.hasSlot("strong")).toBe(false);
  await expect(manager.acquire("strong")).rejects.toThrow('Slot "strong"');
});

const long: SlotModel = {
  ...primary,
  contextTokens: 131_072,
  kvOffload: false,
  kvMiBPerKiloToken: 22,
};

test("slot longo: sobe sem KV na GPU, troca do principal e volta após a ociosidade", async () => {
  const { manager, state } = setup({
    models: { primary, long },
    longIdleMs: 30,
    readAvailableRam: async () => 20_000,
  });
  await manager.acquire("primary");
  await manager.acquire("long");
  expect(state.started[1]).toMatchObject({ contextTokens: 131_072, kvOffload: false });
  expect(state.events.at(-1)).toEqual({
    type: "model.loaded",
    modelId: "small",
    contextTokens: 131_072,
  });
  await Bun.sleep(150);
  expect(state.started.at(-1)?.contextTokens).toBe(16_384);
  expect(state.stopped).toEqual(["small", "small"]);
  await manager.stop();
});

test("slot longo sem RAM livre não sobe e diz o motivo", async () => {
  const { manager, state } = setup({
    models: { primary, long },
    readAvailableRam: async () => 1000,
  });
  await manager.acquire("primary");
  expect(await manager.unavailableReason("long")).toContain("RAM livre insuficiente");
  await expect(manager.acquire("long")).rejects.toThrow("1000 MiB livres");
  expect(state.started).toHaveLength(1);
  await manager.stop();
});
