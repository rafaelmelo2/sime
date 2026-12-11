import {
  DEFAULT_LOCAL_CONTEXT_TOKENS,
  type EmbeddingDevice,
  type LocalModelConfig,
  type RuntimeVariant,
} from "../config/schema.ts";
import type { HardwareInfo } from "./hardware.ts";

export const RUNTIME_BUILD = "b13146";
export const RUNTIME_BASE_URL = `https://github.com/ggml-org/llama.cpp/releases/download/${RUNTIME_BUILD}/`;
export const REMOTE_MODEL_ID = "claude-opus-5-5";

/** Driver mínimo que roda o CUDA 12.8 da build fixa. */
const MIN_CUDA_12_8_DRIVER_MAJOR = 570;
const ALL_LAYERS_ON_GPU = -1;
const NO_LAYERS_ON_GPU = 0;

export type RuntimeAsset = Readonly<{ file: string; sha256: string }>;

export const RUNTIME_ASSETS: Readonly<Record<RuntimeVariant, readonly RuntimeAsset[]>> = {
  "cuda-12.8": [
    {
      file: "llama-b13146-bin-ubuntu-cuda-12.8-x64.tar.gz",
      sha256: "70791e56bc2887a4d1639b2080a86dfd4e47e153d3e7566e84cc75e0105594c0",
    },
    {
      file: "cudart-llama-b13146-bin-ubuntu-cuda-12.8-x64.tar.gz",
      sha256: "413ff751602f8c267e48c8836a08092123f1173ef3d1d93e52b673f029908d23",
    },
  ],
  "cuda-13.5": [
    {
      file: "llama-b13146-bin-ubuntu-cuda-13.5-x64.tar.gz",
      sha256: "56958b6dacec8448e20d7baab3bdae3cd6f4fa3be3d26926455a2ac4ca634d25",
    },
    {
      file: "cudart-llama-b13146-bin-ubuntu-cuda-13.5-x64.tar.gz",
      sha256: "b323332d8f310ff12a7fd87f55f61880da3dea6ee014a006d676203660c8b4fd",
    },
  ],
  vulkan: [
    {
      file: "llama-b13146-bin-ubuntu-vulkan-x64.tar.gz",
      sha256: "fddf8052d740f6c072e2deff3a9e8d8194a7f6a51ef57330d97eb7f51c3db331",
    },
  ],
  cpu: [
    {
      file: "llama-b13146-bin-ubuntu-x64.tar.gz",
      sha256: "804a500dba2cd0096970128fa826a8ba9b60c614ec190407d6ca520183aa9dda",
    },
  ],
};

export type CatalogModel = Readonly<{
  id: string;
  repo: string;
  file: string;
  bytes: number;
  sha256: string;
  minVramMiB: number;
  /** VRAM medida com o modelo inteiro na GPU: 16k de contexto, KV q8_0, `-np 1` (ADR 0002). */
  requiredMiB: number;
  /** VRAM (ou RAM, com `--no-kv-offload`) a mais por mil tokens de janela, KV q8_0, `-np 1`. */
  kvMiBPerKiloToken: number;
  /** `block_count` do GGUF (n_layer do llama-server). */
  layers: number;
}>;

/** Ordenado do maior para o menor: o primeiro que cabe na VRAM vence. */
export const LOCAL_MODELS: readonly CatalogModel[] = [
  {
    id: "qwen3.5-9b",
    repo: "unsloth/Qwen3.5-9B-GGUF",
    file: "Qwen3.5-9B-Q4_K_M.gguf",
    bytes: 5_680_522_464,
    sha256: "03b74727a860a56338e042c4420bb3f04b2fec5734175f4cb9fa853daf52b7e8",
    minVramMiB: 8000,
    requiredMiB: 5536, // medido: delta de memory.used com 16k, KV q8_0, -np 1 (RTX 3060, 4B descarregado)
    kvMiBPerKiloToken: 21, // medido: 16k = ~5500 MiB e 64k = ~6510 MiB (RTX 3060, b13146)
    layers: 32,
  },
  {
    id: "qwen3.5-4b",
    repo: "unsloth/Qwen3.5-4B-GGUF",
    file: "Qwen3.5-4B-Q4_K_M.gguf",
    bytes: 2_740_937_888,
    sha256: "00fe7986ff5f6b463e62455821146049db6f9313603938a70800d1fb69ef11a4",
    minVramMiB: 3500,
    requiredMiB: 3200,
    kvMiBPerKiloToken: 22, // medido: 16k = 3196, 32k = 3549, 64k = 4253 MiB (RTX 3060, b13146)
    layers: 32,
  },
];

export type EmbeddingCatalogModel = Omit<
  CatalogModel,
  "minVramMiB" | "requiredMiB" | "kvMiBPerKiloToken" | "layers"
> &
  Readonly<{
    /** VRAM do servidor de embedding com todas as camadas na GPU (`-c 4096 -ub 512`). */
    gpuMiB: number;
  }>;

/** Modelo de embedding da busca vetorial (SPEC §7); na GPU quando ela passa de 4 GB (ADR 0008). */
export const EMBEDDING_MODEL: EmbeddingCatalogModel = {
  id: "qwen3-embedding-0.6b",
  repo: "Qwen/Qwen3-Embedding-0.6B-GGUF",
  file: "Qwen3-Embedding-0.6B-Q8_0.gguf",
  bytes: 639_150_592,
  sha256: "06507c7b42688469c4e7298b0a1e16deff06caf291cf0a5b278c308249c3e439",
  // medido: pico de memory.used indexando 480 trechos reais em lotes de 16 deu 1172 MiB
  // (GTX 1660 Super, b13146, `-c 4096 -ub 512 -b 512`, ADR 0008)
  gpuMiB: 1180,
};

export function modelUrl(model: Pick<CatalogModel, "repo" | "file">): string {
  return `https://huggingface.co/${model.repo}/resolve/main/${model.file}`;
}

const KIB_PER_KILO_TOKEN = 1024;
/** Janelas oferecidas pela VRAM, da maior para a menor; nunca abaixo da última. */
const CONTEXT_STEPS_TOKENS = [65_536, 32_768, DEFAULT_LOCAL_CONTEXT_TOKENS] as const;
/** O desktop e outros programas também usam a GPU: essa folga não entra na janela. */
export const VRAM_RESERVE_MIB = 1024;
const BYTES_PER_GIB = 1024 ** 3;
/** 262.144 é a janela nativa do Qwen3.5-4B e 9B (`qwen35.context_length` no GGUF); não passamos dela. */
const LONG_CONTEXT_STEPS = [
  { minRamGiB: 32, tokens: 262_144 },
  { minRamGiB: 16, tokens: 131_072 },
  { minRamGiB: 8, tokens: 65_536 },
] as const;

/** VRAM do modelo inteiro na GPU com a janela pedida: o medido a 16k mais o KV extra. */
export function requiredMiBFor(model: CatalogModel, contextTokens: number): number {
  const extraKiloTokens = (contextTokens - DEFAULT_LOCAL_CONTEXT_TOKENS) / KIB_PER_KILO_TOKEN;
  return model.requiredMiB + extraKiloTokens * model.kvMiBPerKiloToken;
}

/**
 * Maior janela que cabe na VRAM total com a reserva; nunca abaixo de 16k. `sharedMiB` é o que
 * outro servidor do sime ocupa junto (embeddings na GPU, ADR 0008).
 */
export function selectContextTokens(
  model: CatalogModel,
  maxVramMiB: number,
  sharedMiB = 0,
): number {
  const fits = CONTEXT_STEPS_TOKENS.find(
    (tokens) => requiredMiBFor(model, tokens) + VRAM_RESERVE_MIB + sharedMiB <= maxVramMiB,
  );
  return fits ?? DEFAULT_LOCAL_CONTEXT_TOKENS;
}

/**
 * Máquina de "16 GB" informa ~15,6 GiB (memória reservada pelo kernel e pelo
 * firmware): o degrau aceita até 10% abaixo do valor nominal.
 */
const RAM_STEP_TOLERANCE = 0.9;

/** Janela do modo longo (KV na RAM) pela RAM total; undefined = a máquina não comporta. */
export function selectLongContextTokens(ramBytes: number): number | undefined {
  const ramGiB = ramBytes / BYTES_PER_GIB;
  return LONG_CONTEXT_STEPS.find((step) => ramGiB >= step.minRamGiB * RAM_STEP_TOLERANCE)?.tokens;
}

function driverMajor(driverVersion: string): number {
  return Number.parseInt(driverVersion, 10);
}

export function selectRuntimeVariant(hardware: HardwareInfo): RuntimeVariant {
  const hasCompatibleDriver = hardware.gpus.some(
    (gpu) => driverMajor(gpu.driverVersion) >= MIN_CUDA_12_8_DRIVER_MAJOR,
  );
  return hasCompatibleDriver ? "cuda-12.8" : "cpu";
}

function findModel(id: string): CatalogModel {
  const found = LOCAL_MODELS.find((model) => model.id === id);
  if (found) return found;
  const known = LOCAL_MODELS.map((model) => model.id).join(", ");
  throw new Error(`Modelo "${id}" não existe no catálogo. Disponíveis: ${known}`);
}

function pickModelForVram(maxVramMiB: number): CatalogModel {
  const fits = LOCAL_MODELS.find((model) => maxVramMiB >= model.minVramMiB);
  return fits ?? findModel("qwen3.5-4b");
}

/** Escolhe o modelo local pela maior VRAM; `overrideId` força um modelo do catálogo. */
export function selectLocalModel(hardware: HardwareInfo, overrideId?: string): LocalModelConfig {
  const maxVramMiB = Math.max(0, ...hardware.gpus.map((gpu) => gpu.vramMiB));
  const model = overrideId ? findModel(overrideId) : pickModelForVram(maxVramMiB);
  const contextTokens = selectContextTokens(model, maxVramMiB, embeddingVramMiB(maxVramMiB));
  const longContextTokens = selectLongContextTokens(hardware.ramBytes);
  const hasLongMode = longContextTokens !== undefined && longContextTokens > contextTokens;
  return {
    id: model.id,
    file: model.file,
    contextTokens,
    gpuLayers: maxVramMiB >= model.minVramMiB ? ALL_LAYERS_ON_GPU : NO_LAYERS_ON_GPU,
    ...(hasLongMode ? { longContextTokens } : {}),
  };
}

/** VRAM total mínima para oferecer o modelo forte: o 9B precisa de folga sobre os 4B ou mais de arquivo. */
const MIN_TOTAL_VRAM_FOR_STRONG_MODEL_MIB = 8000;
const PRIMARY_MODEL_FOR_STRONG_ID = "qwen3.5-4b";
const STRONG_MODEL_ID = "qwen3.5-9b";

function toLocalConfig(model: CatalogModel, maxVramMiB: number): LocalModelConfig {
  return {
    id: model.id,
    file: model.file,
    contextTokens: selectContextTokens(model, maxVramMiB, embeddingVramMiB(maxVramMiB)),
    gpuLayers: ALL_LAYERS_ON_GPU,
  };
}

/**
 * Modelo forte local (SPEC §6.2). `overrideId` (`--strong-model`) força um do catálogo; sem ele,
 * só é oferecido o 9B quando a VRAM total chega a 8000 MiB e o principal é o 4B.
 * `gpuLayers` fica em -1: o Model Manager planeja as camadas pela VRAM livre a cada carga.
 */
export function selectStrongModel(
  hardware: HardwareInfo,
  primary: LocalModelConfig,
  overrideId?: string,
): LocalModelConfig | undefined {
  const maxVramMiB = Math.max(0, ...hardware.gpus.map((gpu) => gpu.vramMiB));
  if (overrideId) return toLocalConfig(findModel(overrideId), maxVramMiB);
  const isOffered =
    maxVramMiB >= MIN_TOTAL_VRAM_FOR_STRONG_MODEL_MIB && primary.id === PRIMARY_MODEL_FOR_STRONG_ID;
  return isOffered ? toLocalConfig(findModel(STRONG_MODEL_ID), maxVramMiB) : undefined;
}

/** Até 4 GB a VRAM é toda do chat: embeddings 100% na CPU (decisão do dono, ADR 0008). */
const MAX_VRAM_FOR_CPU_EMBEDDING_MIB = 4096;

function deviceForVram(maxVramMiB: number): EmbeddingDevice {
  return maxVramMiB > MAX_VRAM_FOR_CPU_EMBEDDING_MIB ? "gpu" : "cpu";
}

export function selectEmbeddingDevice(hardware: HardwareInfo): EmbeddingDevice {
  return deviceForVram(Math.max(0, ...hardware.gpus.map((gpu) => gpu.vramMiB)));
}

/** VRAM que os embeddings ocupam ao lado do chat; a janela do chat desconta isso. */
function embeddingVramMiB(maxVramMiB: number): number {
  return deviceForVram(maxVramMiB) === "gpu" ? EMBEDDING_MODEL.gpuMiB : 0;
}

export function findCatalogModel(id: string): CatalogModel {
  return findModel(id);
}
