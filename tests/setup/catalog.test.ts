import { expect, test } from "bun:test";
import {
  selectEmbeddingDevice,
  selectLocalModel,
  selectRuntimeVariant,
  selectStrongModel,
} from "../../src/setup/catalog.ts";
import type { HardwareInfo } from "../../src/setup/hardware.ts";

function hardwareWith(gpus: HardwareInfo["gpus"]): HardwareInfo {
  return {
    os: "linux",
    isWsl: false,
    cpuModel: "cpu",
    cpuCores: 8,
    ramBytes: 1,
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

test("embedding esconde a GPU abaixo de 6 GB de VRAM para não apertar o modelo de chat", () => {
  expect(selectEmbeddingDevice(hardwareWith([gpu(4096)]))).toBe("cpu");
  expect(selectEmbeddingDevice(hardwareWith([]))).toBe("cpu");
  expect(selectEmbeddingDevice(hardwareWith([gpu(12288)]))).toBe("gpu-assist");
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
