import type { PromptPrefix } from "../providers/types.ts";
import {
  type CacheIdentity,
  cacheFileExists,
  cacheIdentityHash,
  conversationFileName,
  DEFAULT_PROMPT_CACHE_MAX_BYTES,
  ensureCacheDir,
  KEPT_CONVERSATIONS,
  KEPT_PREFIXES,
  prefixFileName,
  pruneCacheBytes,
  pruneCacheFiles,
  readSlotState,
  removeCacheFile,
  type SlotState,
  touchCacheFile,
  writeSlotState,
} from "./prompt-cache-files.ts";
import type { RunningRecord, ServerSpec } from "./run-registry.ts";
import { createSlotClient, type SlotClient, SlotUnsupportedError } from "./slot-client.ts";

/** Na saída, o salvamento não pode segurar o fechamento da tela por muito tempo. */
const SAVE_BEFORE_STOP_TIMEOUT_MS = 15_000;

export type SlotCacheOptions = Readonly<{
  dir: string;
  /** Quem está no slot do servidor compartilhado (`run/chat-slot.json`). */
  stateFile: string;
  /** Identidade do cache do servidor; null = sem cache (ex.: vários slots). */
  identityOf: (spec: ServerSpec) => CacheIdentity | null;
  now: () => number;
  /** Andamento mostrado durante o turno ("Restaurando a conversa salva"). */
  onActivity: (message: string) => void;
  client?: SlotClient;
  keepConversations?: number;
  keepPrefixes?: number;
  /** Teto em bytes da pasta inteira. */
  maxBytes?: number;
}>;

/**
 * Cache do prompt no disco (ADR 0009): o slot do servidor é salvo por conversa antes de sair ou
 * trocar de dono, restaurado antes do próximo pedido da conversa, e o prefixo fixo (ferramentas
 * e sistema) fica aquecido para conversas novas. Toda falha vira releitura, nunca erro.
 */
export type SlotCache = Readonly<{
  setConversation: (id: string, prefix: () => PromptPrefix | null) => void;
  /** Antes de cada pedido local, já com a vez na fila: põe a conversa desta tela no slot. */
  prepare: (server: RunningRecord, signal?: AbortSignal) => Promise<void>;
  /** Antes de desligar o servidor (repouso, troca, última tela): salva quem está no slot. */
  saveBeforeStop: (server: RunningRecord) => Promise<void>;
  /** O prefixo da conversa desta tela ainda não tem arquivo e ela não tem estado próprio. */
  shouldWarm: (server: RunningRecord) => boolean;
  warm: (server: RunningRecord, signal?: AbortSignal) => Promise<void>;
}>;

type Conversation = Readonly<{ id: string; prefix: () => PromptPrefix | null }>;

function serverIdOf(server: RunningRecord): string {
  return `${server.server.pid}:${server.startedAt}`;
}

function isInterruption(error: unknown): boolean {
  return (
    error instanceof SlotUnsupportedError ||
    (error instanceof Error && (error.name === "AbortError" || error.name === "TimeoutError"))
  );
}

export function createSlotCache(options: SlotCacheOptions): SlotCache {
  const client = options.client ?? createSlotClient();
  const { dir, stateFile, now } = options;
  const keepConversations = options.keepConversations ?? KEPT_CONVERSATIONS;
  const keepPrefixes = options.keepPrefixes ?? KEPT_PREFIXES;
  const maxBytes = options.maxBytes ?? DEFAULT_PROMPT_CACHE_MAX_BYTES;
  let conversation: Conversation | null = null;
  /** Prefixos já tentados nesta tela: uma falha de aquecimento não vira laço. */
  const warmAttempted = new Set<string>();
  /** Preparar e aquecer não se cruzam nesta tela; entre telas, a fila do modelo faz isso. */
  let exclusive: Promise<unknown> = Promise.resolve();
  let warming = false;

  function serialize<T>(task: () => Promise<T>): Promise<T> {
    const run = exclusive.then(task, task);
    exclusive = run.catch(() => undefined);
    return run;
  }

  function stateFor(server: RunningRecord): SlotState {
    const id = serverIdOf(server);
    const state = readSlotState(stateFile);
    return state?.server === id ? state : { server: id, holder: null, dirty: false };
  }

  type Names = Readonly<{ conversation: string; prefix: string | null }>;

  function namesFor(server: RunningRecord): Names | null {
    const identity = options.identityOf(server.spec);
    if (!identity || !conversation) return null;
    const hash = cacheIdentityHash(identity);
    const prefix = conversation.prefix();
    return {
      conversation: conversationFileName(hash, conversation.id),
      prefix: prefix ? prefixFileName(hash, prefix) : null,
    };
  }

  function keepFor(name: string): readonly ["conv" | "prefix", number] {
    return name.startsWith("prefix-") ? ["prefix", keepPrefixes] : ["conv", keepConversations];
  }

  async function save(server: RunningRecord, name: string, signal?: AbortSignal): Promise<void> {
    try {
      ensureCacheDir(dir);
      await client.save(server.baseUrl, name, signal);
      touchCacheFile(dir, name, now());
      const [kind, keep] = keepFor(name);
      pruneCacheFiles(dir, kind, keep);
      pruneCacheBytes(dir, maxBytes, name);
    } catch {
      // Sem salvamento, a próxima vez relê o prompt: mais lento, nunca errado.
    }
  }

  /** Salva o dono atual se o slot mudou desde o último salvamento. */
  async function saveHolder(server: RunningRecord, state: SlotState, signal?: AbortSignal) {
    if (state.holder && state.dirty) await save(server, state.holder, signal);
    return { ...state, dirty: false };
  }

  async function tryRestore(server: RunningRecord, name: string, signal?: AbortSignal) {
    if (!cacheFileExists(dir, name)) return false;
    try {
      await client.restore(server.baseUrl, name, signal);
      touchCacheFile(dir, name, now());
      return true;
    } catch (error) {
      // Arquivo recusado (inválido, de outro modelo): apaga para não tentar de novo.
      if (!isInterruption(error) && !signal?.aborted) removeCacheFile(dir, name);
      return false;
    }
  }

  async function prepareNow(server: RunningRecord, signal?: AbortSignal): Promise<void> {
    const names = namesFor(server);
    if (!names) return;
    const state = stateFor(server);
    if (state.holder === names.conversation) {
      if (!state.dirty) writeSlotState(stateFile, { ...state, dirty: true });
      return;
    }
    await saveHolder(server, state, signal);
    let restored = false;
    if (cacheFileExists(dir, names.conversation)) {
      options.onActivity("Restaurando a conversa salva");
      restored = await tryRestore(server, names.conversation, signal);
    }
    if (!restored && names.prefix && state.holder !== names.prefix) {
      if (cacheFileExists(dir, names.prefix))
        options.onActivity("Restaurando as instruções salvas");
      await tryRestore(server, names.prefix, signal);
    }
    // O pedido que vem agora muda o slot: ele passa a ser desta conversa.
    writeSlotState(stateFile, {
      server: serverIdOf(server),
      holder: names.conversation,
      dirty: true,
    });
  }

  function shouldWarm(server: RunningRecord): boolean {
    const names = namesFor(server);
    if (!names?.prefix || warmAttempted.has(names.prefix)) return false;
    if (cacheFileExists(dir, names.prefix) || cacheFileExists(dir, names.conversation))
      return false;
    const holder = stateFor(server).holder;
    return holder !== names.conversation && holder !== names.prefix;
  }

  async function warmNow(server: RunningRecord, signal?: AbortSignal): Promise<void> {
    if (!shouldWarm(server)) return;
    const prefix = conversation?.prefix();
    const names = namesFor(server);
    if (!prefix || !names?.prefix) return;
    warmAttempted.add(names.prefix);
    const state = await saveHolder(server, stateFor(server), signal);
    // Durante o aquecimento o conteúdo do slot é incerto: ninguém é dono.
    writeSlotState(stateFile, { ...state, holder: null });
    try {
      await client.warm(server.baseUrl, prefix, signal);
    } catch {
      return;
    }
    await save(server, names.prefix, signal);
    writeSlotState(stateFile, { server: serverIdOf(server), holder: names.prefix, dirty: false });
  }

  return {
    setConversation: (id, prefix) => {
      conversation = { id, prefix };
    },
    prepare: (server, signal) => {
      if (warming) options.onActivity("Terminando de ler as instruções do sistema");
      return serialize(() => prepareNow(server, signal));
    },
    saveBeforeStop: async (server) => {
      const state = readSlotState(stateFile);
      if (state?.server !== serverIdOf(server) || !state.holder || !state.dirty) return;
      const next = await saveHolder(
        server,
        state,
        AbortSignal.timeout(SAVE_BEFORE_STOP_TIMEOUT_MS),
      );
      writeSlotState(stateFile, next);
    },
    shouldWarm,
    warm: (server, signal) =>
      serialize(async () => {
        warming = true;
        try {
          await warmNow(server, signal);
        } finally {
          warming = false;
        }
      }),
  };
}
