import { join } from "node:path";
import type { SimeEvent } from "../events/types.ts";
import { ALL_GPU_LAYERS, planGpuLayers } from "./gpu-layers.ts";
import {
  type LlamaServer,
  type LlamaServerOptions,
  modelIdFromPath,
  startLlamaServer,
} from "./llama-server.ts";
import { readAvailableRamMiB } from "./ram-probe.ts";
import { readFreeVramMiB } from "./vram-probe.ts";

/** Depois deste tempo sem uso, o modelo forte cede a VRAM de volta ao principal. */
export const STRONG_IDLE_MS = 5 * 60_000;
/** Depois deste tempo sem uso, a janela longa (KV na RAM, lenta) volta ao principal. */
export const LONG_IDLE_MS = 5 * 60_000;
/** Folga sobre o KV estimado: buffers de computação e o crescimento do processo. */
const RAM_KV_MARGIN = 1.2;
const KIB_PER_KILO_TOKEN = 1024;
const CHAT_SERVER_LOG = "llama-server.log";

export type ModelSlot = "primary" | "strong" | "long";

export type SlotModel = Readonly<{
  file: string;
  contextTokens: number;
  /** -1 = automático (o plano decide pela VRAM livre); outro valor é respeitado. */
  gpuLayers: number;
  /** VRAM medida com o modelo inteiro na GPU no contexto configurado. */
  requiredMiB: number;
  totalLayers: number;
  /** false mantém o KV na RAM (`--no-kv-offload`); ausente = KV na GPU. */
  kvOffload?: boolean;
  /** MiB de KV por mil tokens; com `kvOffload: false` serve para conferir a RAM livre antes de subir. */
  kvMiBPerKiloToken?: number;
}>;

export type ModelEvent = Extract<SimeEvent, { type: "model.loaded" | "model.unloaded" }>;

export type AcquiredModel = Readonly<{ baseUrl: string; modelId: string }>;

export type ModelManagerOptions = Readonly<{
  binaryPath: string;
  modelsDir: string;
  logsDir: string;
  models: Readonly<{ primary: SlotModel; strong?: SlotModel; long?: SlotModel }>;
  onEvent?: (event: ModelEvent) => void;
  /** Injetáveis para teste. */
  startServer?: (options: LlamaServerOptions) => Promise<LlamaServer>;
  readFreeVram?: () => Promise<number | null>;
  readAvailableRam?: () => Promise<number | null>;
  strongIdleMs?: number;
  longIdleMs?: number;
}>;

export type ModelManager = Readonly<{
  acquire: (slot: ModelSlot) => Promise<AcquiredModel>;
  /** Id que o slot terá quando carregado, sem subir nada. */
  modelIdOf: (slot: ModelSlot) => string;
  contextTokensOf: (slot: ModelSlot) => number;
  hasSlot: (slot: ModelSlot) => boolean;
  /** Motivo pelo qual o slot não sobe agora (hoje: RAM livre curta para o KV longo); null = pode subir. */
  unavailableReason: (slot: ModelSlot) => Promise<string | null>;
  /** Marca uso recente: adia a volta do slot forte para o principal. */
  markUsed: () => void;
  /** Desliga o servidor ativo; um novo `acquire` sobe de novo. */
  stop: () => Promise<void>;
  release: () => Promise<void>;
}>;

type ActiveServer = Readonly<{ slot: ModelSlot; server: LlamaServer; contextTokens: number }>;

export function createModelManager(options: ModelManagerOptions): ModelManager {
  const startServer = options.startServer ?? startLlamaServer;
  const readFreeVram = options.readFreeVram ?? readFreeVramMiB;
  const readAvailableRam = options.readAvailableRam ?? readAvailableRamMiB;
  const idleMsBySlot = {
    primary: 0,
    strong: options.strongIdleMs ?? STRONG_IDLE_MS,
    long: options.longIdleMs ?? LONG_IDLE_MS,
  } as const;
  let active: ActiveServer | undefined;
  let queue: Promise<unknown> = Promise.resolve();
  let idleTimer: ReturnType<typeof setTimeout> | undefined;
  let lastUsedAt = Date.now();

  function modelFor(slot: ModelSlot): SlotModel {
    const model = options.models[slot];
    if (!model) {
      throw new Error(`Slot "${slot}" não configurado no Model Manager; esperado "primary"`);
    }
    return model;
  }

  async function unavailableReason(slot: ModelSlot): Promise<string | null> {
    const model = modelFor(slot);
    if (model.kvOffload !== false || active?.slot === slot) return null;
    const availableMiB = await readAvailableRam();
    if (availableMiB === null) return null;
    const neededMiB = Math.ceil(
      ((model.kvMiBPerKiloToken ?? 0) * model.contextTokens * RAM_KV_MARGIN) / KIB_PER_KILO_TOKEN,
    );
    if (availableMiB >= neededMiB) return null;
    return `RAM livre insuficiente para a janela longa de ${model.contextTokens} tokens: ${availableMiB} MiB livres, preciso de ${neededMiB} MiB`;
  }

  /** Serializa as operações: nunca há dois llama-server de chat subindo juntos. */
  function enqueue<T>(task: () => Promise<T>): Promise<T> {
    const run = queue.then(task, task);
    // O erro volta a quem chamou por `run`; aqui só mantém a fila andando.
    queue = run.catch(() => undefined);
    return run;
  }

  async function chooseGpuLayers(model: SlotModel): Promise<number> {
    if (model.gpuLayers !== ALL_GPU_LAYERS) return model.gpuLayers;
    const freeMiB = await readFreeVram();
    if (freeMiB === null) return ALL_GPU_LAYERS;
    return planGpuLayers({
      requiredMiB: model.requiredMiB,
      freeMiB,
      totalLayers: model.totalLayers,
    }).gpuLayers;
  }

  async function unloadActive(): Promise<void> {
    if (!active) return;
    const previous = active;
    active = undefined;
    await previous.server.stop();
    options.onEvent?.({ type: "model.unloaded", modelId: previous.server.modelId });
  }

  async function load(slot: ModelSlot): Promise<ActiveServer> {
    const model = modelFor(slot);
    const gpuLayers = await chooseGpuLayers(model);
    const server = await startServer({
      binaryPath: options.binaryPath,
      modelPath: join(options.modelsDir, model.file),
      contextTokens: model.contextTokens,
      gpuLayers,
      ...(model.kvOffload === undefined ? {} : { kvOffload: model.kvOffload }),
      logFile: join(options.logsDir, CHAT_SERVER_LOG),
      role: "chat",
    });
    options.onEvent?.({
      type: "model.loaded",
      modelId: server.modelId,
      contextTokens: model.contextTokens,
    });
    return { slot, server, contextTokens: model.contextTokens };
  }

  async function switchTo(slot: ModelSlot): Promise<AcquiredModel> {
    if (active?.slot !== slot) {
      await unloadActive();
      active = await load(slot);
    }
    lastUsedAt = Date.now();
    scheduleIdleCheck();
    const { baseUrl, modelId } = active.server;
    return { baseUrl, modelId };
  }

  function scheduleIdleCheck(): void {
    clearTimeout(idleTimer);
    idleTimer = undefined;
    if (!active || active.slot === "primary") return;
    const remaining = Math.max(0, lastUsedAt + idleMsBySlot[active.slot] - Date.now());
    idleTimer = setTimeout(returnToPrimary, remaining);
    idleTimer.unref();
  }

  function returnToPrimary(): void {
    idleTimer = undefined;
    if (active && Date.now() - lastUsedAt < idleMsBySlot[active.slot]) {
      scheduleIdleCheck();
      return;
    }
    enqueue(async () => {
      if (active && active.slot !== "primary") await switchTo("primary");
    }).catch(() => {
      // Sem VRAM ou arquivo ausente: o próximo acquire do primário relata o erro de verdade.
    });
  }

  async function stopAll(): Promise<void> {
    clearTimeout(idleTimer);
    idleTimer = undefined;
    await unloadActive();
  }

  const stop = () => enqueue(stopAll);
  return {
    acquire: async (slot) => {
      modelFor(slot);
      return enqueue(async () => {
        const reason = await unavailableReason(slot);
        if (reason) throw new Error(reason);
        return switchTo(slot);
      });
    },
    modelIdOf: (slot) => modelIdFromPath(modelFor(slot).file),
    contextTokensOf: (slot) => modelFor(slot).contextTokens,
    hasSlot: (slot) => options.models[slot] !== undefined,
    unavailableReason: (slot) => enqueue(() => unavailableReason(slot)),
    markUsed: () => {
      lastUsedAt = Date.now();
    },
    stop,
    release: stop,
  };
}
