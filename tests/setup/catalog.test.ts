import { expect, test } from "bun:test";
import {
  selectEmbeddingDevice,
  selectLocalModel,
  selectRuntimeVariant,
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
