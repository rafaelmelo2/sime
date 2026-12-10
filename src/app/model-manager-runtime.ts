import { mkdir } from "node:fs/promises";
import type { SimePaths } from "../config/paths.ts";
import type { LocalModelConfig, SimeConfig } from "../config/schema.ts";
import { createManagedProvider } from "../models/managed-provider.ts";
import {
  createModelManager,
  type ModelEvent,
  type ModelManager,
  type SlotModel,
} from "../models/model-manager.ts";
import type { ModelProvider } from "../providers/types.ts";
import { findCatalogModel } from "../setup/catalog.ts";

function toSlotModel(config: LocalModelConfig): SlotModel {
  const catalog = findCatalogModel(config.id);
  return {
    file: config.file,
    contextTokens: config.contextTokens,
    gpuLayers: config.gpuLayers,
    requiredMiB: catalog.requiredMiB,
    totalLayers: catalog.layers,
  };
}

/** Cria o Model Manager da config; nada sobe até o primeiro `acquire`. Quem chama é dono do `stop()`. */
export async function createConfiguredModelManager(
  paths: SimePaths,
  config: SimeConfig,
  onEvent?: (event: ModelEvent) => void,
): Promise<ModelManager> {
  await mkdir(paths.logs, { recursive: true });
  return createModelManager({
    binaryPath: config.runtime.serverBinary,
    modelsDir: paths.models,
    logsDir: paths.logs,
    models: {
      primary: toSlotModel(config.localModel),
      ...(config.strongLocalModel ? { strong: toSlotModel(config.strongLocalModel) } : {}),
    },
    ...(onEvent ? { onEvent } : {}),
  });
}

/** `local` sempre existe; `strong` só quando a config tem `strongLocalModel`. */
export function createManagedProviders(
  manager: ModelManager,
): Readonly<{ local: ModelProvider; strong?: ModelProvider }> {
  const local = createManagedProvider({ manager, slot: "primary" });
  if (!manager.hasSlot("strong")) return { local };
  return { local, strong: createManagedProvider({ manager, slot: "strong" }) };
}
