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
import { findCatalogModel, requiredMiBFor } from "../setup/catalog.ts";

function toSlotModel(config: LocalModelConfig): SlotModel {
  const catalog = findCatalogModel(config.id);
  return {
    file: config.file,
    contextTokens: config.contextTokens,
    gpuLayers: config.gpuLayers,
    requiredMiB: requiredMiBFor(catalog, config.contextTokens),
    totalLayers: catalog.layers,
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
