import type { SimePaths } from "../config/paths.ts";
import { MAX_PARALLEL_SLOTS, type SimeConfig } from "../config/schema.ts";
import { saveConfig } from "../config/store.ts";
import { parallelRefusal } from "../models/parallel-slots.ts";
import { systemProcessOps } from "../models/process-identity.ts";
import { readAvailableRamMiB } from "../models/ram-probe.ts";
import { createRunRegistry } from "../models/run-registry.ts";
import { readFreeVramMiB } from "../models/vram-probe.ts";
import { findCatalogModel, requiredMiBFor } from "../setup/catalog.ts";

export type ParallelDeps = Readonly<{
  readFreeVram: () => Promise<number | null>;
  readAvailableRam: () => Promise<number | null>;
  /** VRAM do servidor de chat do sime carregado agora (é ele que será trocado); 0 se parado. */
  chatServerMiB: () => number;
}>;

function parseSlots(raw: string | undefined): number {
  const slots = Number(raw);
  if (!Number.isInteger(slots) || slots < 1 || slots > MAX_PARALLEL_SLOTS) {
    throw new Error(
      `sime parallel: recebi "${raw ?? ""}"; esperado um inteiro de 1 a ${MAX_PARALLEL_SLOTS}, ex.: sime parallel 2`,
    );
  }
  return slots;
}

function defaultDeps(paths: SimePaths): ParallelDeps {
  return {
    readFreeVram: readFreeVramMiB,
    readAvailableRam: readAvailableRamMiB,
    chatServerMiB: () => {
      const registry = createRunRegistry({ dir: paths.run, processes: systemProcessOps() });
      const record = registry.readServer("chat");
      return record?.status === "running" ? record.spec.vramMiB : 0;
    },
  };
}

/**
 * `sime parallel <n>`: quantos pedidos o servidor de chat atende ao mesmo tempo (ADR 0008).
 * Só grava se a memória de agora comporta N janelas inteiras com a folga; nunca muda sozinho.
 */
export async function runParallelCommand(
  paths: SimePaths,
  config: SimeConfig,
  rawSlots: string | undefined,
  deps: ParallelDeps = defaultDeps(paths),
): Promise<string> {
  const slots = parseSlots(rawSlots);
  const local = config.localModel;
  const catalog = findCatalogModel(local.id);
  const freeVram = await deps.readFreeVram();
  const refusal = parallelRefusal({
    slots,
    contextTokens: local.contextTokens,
    requiredMiB: requiredMiBFor(catalog, local.contextTokens),
    kvMiBPerKiloToken: catalog.kvMiBPerKiloToken,
    // O servidor de chat do sime será trocado: a VRAM dele conta como livre.
    freeVramMiB: freeVram === null ? null : freeVram + deps.chatServerMiB(),
    availableRamMiB: await deps.readAvailableRam(),
    gpuLayers: local.gpuLayers,
  });
  if (refusal) throw new Error(`Paralelismo de ${slots} recusado: ${refusal}.`);
  await saveConfig(paths, { ...config, localModel: { ...local, parallelSlots: slots } });
  const plural = slots === 1 ? "1 pedido por vez" : `${slots} pedidos ao mesmo tempo`;
  return `Paralelismo salvo: ${plural}. Vale na próxima carga do modelo (depois do repouso ou ao reabrir o sime).`;
}
