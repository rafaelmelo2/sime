import { expect, test } from "bun:test";
import { ALL_GPU_LAYERS, planGpuLayers, SAFETY_MARGIN_MIB } from "../../src/models/gpu-layers.ts";

const LAYERS = 32;

test("cabe com a margem: todas as camadas", () => {
  const plan = planGpuLayers({
    requiredMiB: 3200,
    freeMiB: 3200 + SAFETY_MARGIN_MIB,
    totalLayers: LAYERS,
  });
  expect(plan.gpuLayers).toBe(ALL_GPU_LAYERS);
  expect(plan.reason).toContain("cabe inteiro");
});

test("não cabe: offload parcial proporcional, arredondado para baixo", () => {
  // (4096 - 512) / 7000 = 0,512 -> 16,38 camadas
  const plan = planGpuLayers({ requiredMiB: 7000, freeMiB: 4096, totalLayers: LAYERS });
  expect(plan.gpuLayers).toBe(16);
  expect(plan.reason).toContain("16 de 32");
});

test("abaixo de 25% das camadas, CPU", () => {
  const plan = planGpuLayers({ requiredMiB: 7000, freeMiB: 2000, totalLayers: LAYERS });
  expect(plan.gpuLayers).toBe(0);
  expect(plan.reason).toContain("CPU");
});

test("exatamente 25% ainda faz offload parcial", () => {
  const plan = planGpuLayers({ requiredMiB: 4000, freeMiB: 1512, totalLayers: LAYERS });
  expect(plan.gpuLayers).toBe(8);
});

test("menos livre que a margem: CPU", () => {
  expect(planGpuLayers({ requiredMiB: 3200, freeMiB: 100, totalLayers: LAYERS }).gpuLayers).toBe(0);
});
