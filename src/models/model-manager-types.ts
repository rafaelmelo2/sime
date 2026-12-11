import type { SimeEvent } from "../events/types.ts";
import type { PromptPrefix } from "../providers/types.ts";
import type { InstanceLease } from "./instance-lease.ts";
import type { LlamaServer, LlamaServerOptions } from "./llama-server.ts";
import type { RunRegistry } from "./run-registry.ts";
import type { SlotUse } from "./slot-cache.ts";
import type { SlotClient } from "./slot-client.ts";

/** Tipos do Model Manager (ADR 0008 e 0009); a implementação fica em `model-manager.ts`. */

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
  /** MiB de KV por mil tokens: confere a RAM do modo longo e a memória do paralelismo. */
  kvMiBPerKiloToken?: number;
  /** sha256 do arquivo (catálogo): entra na identidade do cache do prompt (ADR 0009). */
  sha256?: string;
}>;

/** Cache do prompt no disco (ADR 0009); ausente = desligado. */
export type PromptCacheOptions = Readonly<{
  dir: string;
  /** Quem está no slot do servidor compartilhado. */
  stateFile: string;
  /** Build e variante do runtime: o formato do estado salvo muda entre builds. */
  runtimeBuild: string;
  /** Teto de bytes da pasta inteira; os arquivos usados há mais tempo saem primeiro. */
  maxBytes?: number;
  client?: SlotClient;
}>;

export type ModelEvent = Extract<
  SimeEvent,
  { type: "model.loading" | "model.loaded" | "model.unloaded" | "status" | "turn.activity" }
>;

export type AcquiredModel = Readonly<{ baseUrl: string; modelId: string }>;

export type ModelManagerOptions = Readonly<{
  binaryPath: string;
  modelsDir: string;
  logsDir: string;
  models: Readonly<{ primary: SlotModel; strong?: SlotModel; long?: SlotModel }>;
  /** Estado compartilhado entre as telas do sime (ADR 0008). */
  registry: RunRegistry;
  lease: InstanceLease;
  onEvent?: (event: ModelEvent) => void;
  /** 0 desliga o descarregamento por ociosidade. */
  idleUnloadMs?: number;
  /** Pedidos ao mesmo tempo no modo normal; validado pela memória a cada carga. */
  parallelSlots?: number;
  promptCache?: PromptCacheOptions;
  /** Desliga o que disputa a VRAM com o chat (embeddings na GPU) antes de ele subir. */
  makeRoomForChat?: () => Promise<void>;
  /** Injetáveis para teste. */
  startServer?: (options: LlamaServerOptions) => Promise<LlamaServer>;
  readFreeVram?: () => Promise<number | null>;
  readAvailableRam?: () => Promise<number | null>;
  now?: () => number;
  /** Intervalo do relógio de ociosidade e da observação; 0 = só pelo `tick()`. */
  checkIntervalMs?: number;
  switchWaitMs?: number;
  pollMs?: number;
  threads?: number;
}>;

export type ModelManager = Readonly<{
  /** Garante o slot carregado (espera carga em andamento) e devolve o endereço atual. */
  acquire: (slot: ModelSlot, reason?: string) => Promise<AcquiredModel>;
  /** Id que o slot terá quando carregado, sem subir nada. */
  modelIdOf: (slot: ModelSlot) => string;
  contextTokensOf: (slot: ModelSlot) => number;
  hasSlot: (slot: ModelSlot) => boolean;
  /** Motivo pelo qual o slot não sobe agora (hoje: RAM livre curta para o KV longo); null = pode subir. */
  unavailableReason: (slot: ModelSlot) => Promise<string | null>;
  /**
   * O turno começou (antes da busca de contexto): segura o repouso do chat em todas as telas e
   * pausa a indexação até a função devolvida rodar no fim do turno.
   */
  holdTurn: () => () => void;
  /** Entra na fila justa entre as telas e espera a vez; a função devolvida libera o turno. */
  beginTurn: (signal?: AbortSignal) => Promise<() => void>;
  /** Devolve a vez durante uma espera longa (aprovação); a função devolvida volta ao fim da fila. */
  pauseTurn: () => (signal?: AbortSignal) => Promise<void>;
  /** A pessoa digitou: zera o relógio de ociosidade e sobe o modelo em segundo plano se estiver desligado. */
  notifyActivity: () => void;
  /** Uma volta do relógio: observa mudanças de outras telas e desliga por ociosidade. */
  tick: () => Promise<void>;
  /** Saída desta tela: desliga o servidor se nenhuma outra tela do sime estiver aberta. */
  release: () => Promise<void>;
  /**
   * Saída desta tela sem esperar nada: para o relógio e cancela carga e aquecimento. Quem
   * desliga os servidores depois é o processo de saída (`sime` solto do terminal).
   */
  detach: () => void;
  /** Conversa ativa desta tela e o prefixo fixo do pedido dela (ADR 0009). */
  setConversation: (id: string, prefix: () => PromptPrefix | null) => void;
  /**
   * Antes de cada pedido, com a vez na fila: restaura a conversa desta tela no slot ou, com `use`
   * de um agente (prefixo diferente do da conversa), o prefixo aquecido dele (ADR 0011).
   */
  prepareSlot: (signal?: AbortSignal, use?: SlotUse) => Promise<void>;
}>;
