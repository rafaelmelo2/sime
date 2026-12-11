import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import type { SimePaths } from "../config/paths.ts";
import {
  DEFAULT_PROMPT_CACHE_MAX_GIB,
  type LocalModelConfig,
  type SimeConfig,
} from "../config/schema.ts";
import { createEmbeddingGpuEvictor } from "../context/embedding-runtime.ts";
import { createManagedProvider } from "../models/managed-provider.ts";
import {
  createModelManager,
  type ModelEvent,
  type ModelManager,
  type SlotModel,
} from "../models/model-manager.ts";
import type { ModelProvider } from "../providers/types.ts";
import { findCatalogModel, requiredMiBFor } from "../setup/catalog.ts";
import type { RunInstance } from "./run-instance.ts";

const MS_PER_SECOND = 1000;
const BYTES_PER_GIB = 1024 ** 3;
/** Quem está no slot do servidor de chat compartilhado (ADR 0009). */
export const CHAT_SLOT_STATE_FILE = "chat-slot.json";

/** Teto em bytes da pasta do cache do prompt, pela config (ADR 0009). */
export function promptCacheMaxBytes(config: SimeConfig | undefined): number {
  const gib = config?.localModel.promptCacheMaxGiB ?? DEFAULT_PROMPT_CACHE_MAX_GIB;
  return Math.round(gib * BYTES_PER_GIB);
}

function toSlotModel(config: LocalModelConfig): SlotModel {
  const catalog = findCatalogModel(config.id);
  return {
    file: config.file,
    contextTokens: config.contextTokens,
    gpuLayers: config.gpuLayers,
    requiredMiB: requiredMiBFor(catalog, config.contextTokens),
    totalLayers: catalog.layers,
    kvMiBPerKiloToken: catalog.kvMiBPerKiloToken,
    sha256: catalog.sha256,
  };
}

/** Mesmo arquivo do principal, janela longa com KV na RAM; só existe se a janela longa for maior. */
function toLongSlotModel(config: LocalModelConfig): SlotModel | undefined {
  const { longContextTokens } = config;
  if (longContextTokens === undefined || longContextTokens <= config.contextTokens)
    return undefined;
  const catalog = findCatalogModel(config.id);
  return {
    ...toSlotModel(config),
    contextTokens: longContextTokens,
    // Sem o KV na GPU, os pesos (medidos a 16k) são o que o plano de camadas precisa.
    requiredMiB: catalog.requiredMiB,
    kvOffload: false,
    kvMiBPerKiloToken: catalog.kvMiBPerKiloToken,
  };
}

function longModelEntry(config: LocalModelConfig): { long?: SlotModel } {
  const long = toLongSlotModel(config);
  return long ? { long } : {};
}

/** Cria o Model Manager da config; nada sobe até o primeiro `acquire`. Quem chama é dono do `release()`. */
export async function createConfiguredModelManager(
  paths: SimePaths,
  config: SimeConfig,
  instance: RunInstance,
  onEvent?: (event: ModelEvent) => void,
): Promise<ModelManager> {
  await mkdir(paths.logs, { recursive: true });
  const embeddingOnGpu = config.embedding !== undefined && config.embedding.device !== "cpu";
  return createModelManager({
    registry: instance.registry,
    lease: instance.lease,
    idleUnloadMs: config.localModel.idleUnloadSeconds * MS_PER_SECOND,
    parallelSlots: config.localModel.parallelSlots,
    ...(embeddingOnGpu
      ? {
          makeRoomForChat: createEmbeddingGpuEvictor(instance.registry, (message) =>
            onEvent?.({ type: "status", message }),
          ),
        }
      : {}),
    binaryPath: config.runtime.serverBinary,
    promptCache: {
      dir: paths.promptCache,
      stateFile: join(paths.run, CHAT_SLOT_STATE_FILE),
      runtimeBuild: `${config.runtime.build}-${config.runtime.variant}`,
      maxBytes: promptCacheMaxBytes(config),
    },
    modelsDir: paths.models,
    logsDir: paths.logs,
    models: {
      primary: toSlotModel(config.localModel),
      ...longModelEntry(config.localModel),
      ...(config.strongLocalModel ? { strong: toSlotModel(config.strongLocalModel) } : {}),
    },
    ...(onEvent ? { onEvent } : {}),
  });
}

/** `local` sempre existe; `strong` e `long` só quando a config os tem. */
export function createManagedProviders(
  manager: ModelManager,
): Readonly<{ local: ModelProvider; strong?: ModelProvider; long?: ModelProvider }> {
  const local = createManagedProvider({ manager, slot: "primary" });
  const strong = manager.hasSlot("strong")
    ? { strong: createManagedProvider({ manager, slot: "strong" }) }
    : {};
  const long = manager.hasSlot("long")
    ? { long: createManagedProvider({ manager, slot: "long" }) }
    : {};
  return { local, ...strong, ...long };
}
