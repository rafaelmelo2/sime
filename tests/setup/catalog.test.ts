import { expect, test } from "bun:test";
import {
  findCatalogModel,
  requiredMiBFor,
  selectContextTokens,
  selectEmbeddingDevice,
  selectLocalModel,
  selectLongContextTokens,
  selectRuntimeVariant,
  selectStrongModel,
} from "../../src/setup/catalog.ts";
import type { HardwareInfo } from "../../src/setup/hardware.ts";

const GIB = 1024 ** 3;

function hardwareWith(gpus: HardwareInfo["gpus"], ramBytes = 1): HardwareInfo {
  return {
    os: "linux",
    isWsl: false,
    cpuModel: "cpu",
    cpuCores: 8,
    ramBytes,
    freeDiskBytes: 1,
    gpus,
  };
}
const gpu = (vramMiB: number, driverVersion = "595.95") => ({
  name: "GPU",
  vramMiB,
  driverVersion,
});

test("driver >= 570 escolhe cuda-12.8", () => {
  expect(selectRuntimeVariant(hardwareWith([gpu(12288, "570.1")]))).toBe("cuda-12.8");
  expect(selectRuntimeVariant(hardwareWith([gpu(12288, "595.95")]))).toBe("cuda-12.8");
});

test("driver antigo ou sem GPU escolhe cpu", () => {
  expect(selectRuntimeVariant(hardwareWith([gpu(12288, "560.3")]))).toBe("cpu");
  expect(selectRuntimeVariant(hardwareWith([]))).toBe("cpu");
});

test("modelo por faixa de VRAM", () => {
  expect(selectLocalModel(hardwareWith([gpu(12288)]))).toMatchObject({
    id: "qwen3.5-9b",
    gpuLayers: -1,
  });
  expect(selectLocalModel(hardwareWith([gpu(4096)]))).toMatchObject({
    id: "qwen3.5-4b",
    gpuLayers: -1,
  });
  expect(selectLocalModel(hardwareWith([gpu(2048)]))).toMatchObject({
    id: "qwen3.5-4b",
    gpuLayers: 0,
  });
  expect(selectLocalModel(hardwareWith([]))).toMatchObject({ gpuLayers: 0 });
});

test("override por id e erro para id desconhecido", () => {
  expect(selectLocalModel(hardwareWith([gpu(12288)]), "qwen3.5-4b").id).toBe("qwen3.5-4b");
  expect(() => selectLocalModel(hardwareWith([]), "nao-existe")).toThrow("nao-existe");
});

test("embedding na GPU acima de 4 GB de VRAM; até 4 GB, 100% CPU", () => {
  expect(selectEmbeddingDevice(hardwareWith([gpu(4096)]))).toBe("cpu");
  expect(selectEmbeddingDevice(hardwareWith([]))).toBe("cpu");
  expect(selectEmbeddingDevice(hardwareWith([gpu(6144)]))).toBe("gpu");
});

test("janela do chat desconta a VRAM dos embeddings na GPU", () => {
  // 6 GB: 6144 - 1024 de reserva - 1180 do embedding = 3940 MiB; o 4B a 32k pede 3552.
  expect(selectLocalModel(hardwareWith([gpu(6144)])).contextTokens).toBe(32_768);
  // 4 GB: embeddings na CPU, a VRAM toda é do chat.
  expect(selectLocalModel(hardwareWith([gpu(4096)])).contextTokens).toBe(16_384);
  expect(selectLocalModel(hardwareWith([gpu(12_288)])).contextTokens).toBe(65_536);
});

const primary4b = { id: "qwen3.5-4b", file: "f", contextTokens: 16384, gpuLayers: -1 };

test("modelo forte: 9B só com 8000 MiB ou mais e principal 4B", () => {
  expect(selectStrongModel(hardwareWith([gpu(12288)]), primary4b)).toMatchObject({
    id: "qwen3.5-9b",
    gpuLayers: -1,
  });
  expect(selectStrongModel(hardwareWith([gpu(4096)]), primary4b)).toBeUndefined();
  expect(
    selectStrongModel(hardwareWith([gpu(12288)]), { ...primary4b, id: "qwen3.5-9b" }),
  ).toBeUndefined();
});

test("--strong-model força mesmo sem VRAM e rejeita id desconhecido", () => {
  expect(selectStrongModel(hardwareWith([gpu(4096)]), primary4b, "qwen3.5-9b")?.id).toBe(
    "qwen3.5-9b",
  );
  expect(() => selectStrongModel(hardwareWith([]), primary4b, "nao-existe")).toThrow("nao-existe");
});

test("requiredMiBFor soma o KV extra por mil tokens ao medido a 16k", () => {
  const model = findCatalogModel("qwen3.5-4b");
  expect(requiredMiBFor(model, 16_384)).toBe(model.requiredMiB);
  expect(requiredMiBFor(model, 65_536)).toBe(model.requiredMiB + 48 * 22);
});

test("janela pela VRAM: maior que cabe com a reserva, nunca abaixo de 16k", () => {
  const model = findCatalogModel("qwen3.5-4b");
  expect(selectContextTokens(model, 12_288)).toBe(65_536);
  expect(selectContextTokens(model, 5000)).toBe(32_768);
  expect(selectContextTokens(model, 4096)).toBe(16_384);
  expect(selectContextTokens(model, 0)).toBe(16_384);
});

test("janela longa pela RAM total: 32 GB 256k, 16 GB 128k, 8 GB 64k, menos disso nada", () => {
  expect(selectLongContextTokens(64 * GIB)).toBe(262_144);
  expect(selectLongContextTokens(32 * GIB)).toBe(262_144);
  expect(selectLongContextTokens(28 * GIB)).toBe(131_072);
  // regressão: 16 GB nominais aparecem como ~15,6 GiB e precisam ganhar 128k
  expect(selectLongContextTokens(16_771_723_264)).toBe(131_072);
  expect(selectLongContextTokens(14 * GIB)).toBe(65_536);
  expect(selectLongContextTokens(16 * GIB)).toBe(131_072);
  expect(selectLongContextTokens(8 * GIB)).toBe(65_536);
  expect(selectLongContextTokens(4 * GIB)).toBeUndefined();
});

test("setup: 12 GB de VRAM e 16 GB de RAM ficam com 64k e longo de 128k", () => {
  const config = selectLocalModel(hardwareWith([gpu(12288)], 16 * GIB), "qwen3.5-4b");
  expect(config).toMatchObject({ contextTokens: 65_536, longContextTokens: 131_072 });
});

test("setup: 32 GB de RAM ganham o longo de 256k, a janela nativa do modelo", () => {
  const config = selectLocalModel(hardwareWith([gpu(12288)], 32 * GIB), "qwen3.5-4b");
  expect(config).toMatchObject({ contextTokens: 65_536, longContextTokens: 262_144 });
});

test("setup: 4 GB de VRAM e 8 GB de RAM ficam com 16k e longo de 64k", () => {
  const config = selectLocalModel(hardwareWith([gpu(4096)], 8 * GIB));
  expect(config).toMatchObject({ contextTokens: 16_384, longContextTokens: 65_536 });
});

test("setup: sem RAM para o longo ou longo que não passa da janela, sem modo longo", () => {
  expect(selectLocalModel(hardwareWith([gpu(4096)], 4 * GIB)).longContextTokens).toBeUndefined();
  expect(
    selectLocalModel(hardwareWith([gpu(12288)], 8 * GIB), "qwen3.5-4b").longContextTokens,
  ).toBeUndefined();
});

test("modelo forte também ganha a janela pela VRAM", () => {
  expect(selectStrongModel(hardwareWith([gpu(12288)]), primary4b)?.contextTokens).toBe(65_536);
});
