import type { AgentCatalog } from "../agents/types.ts";
import type { ContextEngine } from "../context/engine-types.ts";
import { createEventBus } from "../events/bus.ts";
import { redactSecrets } from "../events/redact.ts";
import { PERSISTED_EVENT_TYPES, type TranscriptEntry } from "../events/types.ts";
import type { McpServerStatus } from "../mcp/mcp-runtime.ts";
import type { MemoryStore } from "../memory/types.ts";
import type { PolicyStore } from "../permissions/policy-store.ts";
import type { ChatMessage, ModelProvider, PromptPrefix } from "../providers/types.ts";
import { rebuildMessages } from "../sessions/replay.ts";
import type { SessionStore } from "../sessions/types.ts";
import type { ToolContext, ToolRegistry } from "../tools/types.ts";
import { runTurn, TurnFailedError } from "./agent-loop.ts";
import { createApprovalBroker } from "./approvals.ts";
import { estimateHistoryTokens, omitOldToolOutputs } from "./history-budget.ts";
import { createMemoryActions } from "./memory-actions.ts";
import { createPermissionActions } from "./permission-actions.ts";
import { createContextSession } from "./session-context.ts";
import type { Harness, ProviderChoice } from "./types.ts";
import { addUsage, emptyUsageTotals, sumUsage, type UsageTotals } from "./usage-totals.ts";

const SESSION_LIST_LIMIT = 50;

export type HarnessOptions = Readonly<{
  workspace: string;
  sessionStore: SessionStore;
  providers: Readonly<{ local: ModelProvider; long?: ModelProvider; remote?: ModelProvider }>;
  registry: ToolRegistry;
  /**
   * Ferramentas que valem para permissões e `/permissions`: no orquestrador, as dos especialistas
   * também, porque as aprovações deles passam por este harness. Padrão: `registry`.
   */
  permissionRegistry?: ToolRegistry;
  /** Falso no orquestrador (ADR 0011): sem visão do projeto nem contexto na mensagem. */
  automaticContext?: boolean;
  systemPrompt: string;
  readRoots: readonly string[];
  context?: ContextEngine;
  memory?: MemoryStore;
  agents?: AgentCatalog;
  policy?: PolicyStore;
  /** Estado dos servidores MCP (SPEC §18, Fase 5); sem ele `/mcp` mostra lista vazia. */
  mcpServers?: () => readonly McpServerStatus[];
  /** Janela do modelo local, em tokens; define as frações de visão geral, contexto e histórico. */
  budget?: Readonly<{ contextTokens: number }>;
  /** Ciclo de vida do modelo local (ADR 0008): fila entre telas e aviso de digitação. */
  modelLifecycle?: ModelLifecycle;
}>;

export type ModelLifecycle = Readonly<{
  /** Espera a vez na fila do servidor local; a função devolvida libera. */
  beginTurn: (signal: AbortSignal) => Promise<() => void>;
  /** Devolve a vez enquanto espera algo humano; a função devolvida volta ao fim da fila. */
  pauseTurn: () => (signal?: AbortSignal) => Promise<void>;
  notifyActivity: () => void;
  /**
   * O turno local começou (antes da busca de contexto): segura o repouso do modelo e pausa a
   * indexação até a função devolvida rodar (ADR 0008).
   */
  holdTurn?: () => () => void;
  /** Conversa ativa e o prefixo fixo do pedido local, para o cache do prompt (ADR 0009). */
  setConversation?: (id: string, prefix: () => PromptPrefix | null) => void;
}>;

function toTranscript(messages: readonly ChatMessage[]): TranscriptEntry[] {
  const entries: TranscriptEntry[] = [];
  for (const message of messages) {
    if (message.role !== "user" && message.role !== "assistant") continue;
    if (message.content.trim() === "") continue;
    entries.push({ role: message.role, text: message.content });
  }
  return entries;
}

type Turn = { controller: AbortController; done: Promise<void> };

export function createHarness(options: HarnessOptions): Harness {
  const bus = createEventBus();
  const permissions = createPermissionActions({
    policy: options.policy,
    registry: options.permissionRegistry ?? options.registry,
    workspace: options.workspace,
    bus,
  });
  const approvals = createApprovalBroker(bus, permissions.allow);
  let sessionId = "";
  let history: ChatMessage[] = [];
  let choice: ProviderChoice = "local";
  let turn: Turn | null = null;
  let usageTotals: UsageTotals = emptyUsageTotals();
  const contextSession = createContextSession({
    engine: options.context,
    memory: options.memory,
    workspace: options.workspace,
    basePrompt: options.systemPrompt,
    registry: options.registry,
    bus,
    contextTokens: options.budget?.contextTokens,
    ...(options.automaticContext === false ? { automaticContext: false } : {}),
  });
  const memoryActions = createMemoryActions({
    memory: options.memory,
    workspace: options.workspace,
    getSessionId: () => sessionId,
    bus,
  });

  bus.on("usage.recorded", (event) => {
    usageTotals = addUsage(usageTotals, event);
  });
  bus.onAny((event) => {
    if (PERSISTED_EVENT_TYPES.has(event.type))
      options.sessionStore.append(sessionId, redactSecrets(event));
  });

  /** Só o turno local usa o servidor do Model Manager: com o remoto, não há o que aquecer. */
  function announceConversation(): void {
    options.modelLifecycle?.setConversation?.(sessionId, () =>
      choice === "local" ? contextSession.prefix() : null,
    );
  }

  function startSession(): void {
    sessionId = options.sessionStore.createSession(options.workspace).id;
    history = [];
    usageTotals = emptyUsageTotals();
    contextSession.reset();
    announceConversation();
    bus.emit({ type: "session.created", sessionId, workspace: options.workspace });
  }

  function currentProvider(): ModelProvider {
    return choice === "remote" && options.providers.remote
      ? options.providers.remote
      : options.providers.local;
  }

  /**
   * Aprovação humana pode levar minutos: a tela devolve a vez na fila do modelo local
   * enquanto espera e volta ao fim da fila depois (ADR 0008).
   */
  async function requestApproval(approval: Parameters<typeof approvals.request>[0]) {
    const resume = options.modelLifecycle?.pauseTurn();
    try {
      return await approvals.request(approval);
    } finally {
      const signal = turn?.controller.signal;
      // Turno cancelado durante a espera: a fila não importa mais.
      await resume?.(signal).catch((error: unknown) => {
        if (!signal?.aborted) throw error;
      });
    }
  }

  /** Base compartilhada com os subagentes: a mesma aprovação e a mesma política valem para eles. */
  function toolContextBase(): Omit<ToolContext, "signal"> {
    return {
      workspaceRoot: options.workspace,
      readRoots: options.readRoots,
      requestApproval,
      permissionFor: permissions.permissionFor,
    };
  }

  /** Fila do servidor local: só turnos locais entram; o remoto não disputa a GPU. */
  async function enterQueue(signal: AbortSignal): Promise<() => void> {
    if (choice !== "local" || !options.modelLifecycle) return () => {};
    return options.modelLifecycle.beginTurn(signal);
  }

  async function execute(controller: AbortController): Promise<void> {
    const toolContext = { ...toolContextBase(), signal: controller.signal };
    let leaveQueue: () => void = () => {};
    const releaseTurn =
      choice === "local" ? (options.modelLifecycle?.holdTurn?.() ?? (() => {})) : () => {};
    try {
      if (options.context && options.automaticContext !== false)
        bus.emit({
          type: "turn.activity",
          phase: "retrieving-context",
          message: "Buscando contexto do projeto",
        });
      history = contextSession.trimContexts(await contextSession.attachContext(history), choice);
      const messages = contextSession.prepare(history, choice);
      leaveQueue = await enterQueue(controller.signal);
      history.push(
        ...(await runTurn({
          provider: currentProvider(),
          ...(choice === "local" && options.providers.long
            ? { longContextProvider: options.providers.long }
            : {}),
          registry: options.registry,
          messages,
          toolContext,
          bus,
        })),
      );
    } catch (error) {
      if (error instanceof TurnFailedError) history.push(...error.newMessages);
      if (controller.signal.aborted && !(error instanceof TurnFailedError))
        bus.emit({ type: "turn.cancelled" });
      else
        bus.emit({
          type: "turn.failed",
          message: error instanceof Error ? error.message : String(error),
        });
    } finally {
      leaveQueue();
      releaseTurn();
      bus.emit({ type: "turn.activity", phase: "idle", message: "Pronto" });
    }
  }

  async function sendUserMessage(text: string): Promise<void> {
    if (turn) {
      bus.emit({ type: "status", message: "Aguarde: o turno atual ainda está em andamento." });
      return;
    }
    history.push({ role: "user", content: text });
    bus.emit({ type: "user.message", text });
    const controller = new AbortController();
    const current: Turn = { controller, done: execute(controller) };
    turn = current;
    try {
      await current.done;
    } finally {
      turn = null;
    }
  }

  function cancelTurn(): void {
    turn?.controller.abort();
    approvals.denyAll();
  }

  function refuseWhileBusy(): boolean {
    if (turn) bus.emit({ type: "status", message: "Aguarde o turno atual terminar ou cancele-o." });
    return turn !== null;
  }

  function resumeSession(id: string): void {
    if (refuseWhileBusy()) return;
    const events = options.sessionStore.readEvents(id);
    if (events.length === 0) {
      bus.emit({ type: "status", message: `Sessão "${id}" não encontrada ou sem eventos.` });
      return;
    }
    sessionId = id;
    history = rebuildMessages(events);
    usageTotals = sumUsage(events.map((stored) => stored.event));
    contextSession.reset();
    announceConversation();
    bus.emit({ type: "session.resumed", sessionId, workspace: options.workspace });
    bus.emit({ type: "transcript.replayed", entries: toTranscript(history) });
  }

  function selectProvider(next: ProviderChoice): void {
    if (next === "remote" && !options.providers.remote) {
      bus.emit({
        type: "status",
        message:
          "Nenhum provedor remoto configurado. Rode `sime setup` para informar a chave da Anthropic.",
      });
      return;
    }
    choice = next;
    bus.emit({ type: "status", message: `Provedor ativo: ${currentProvider().id}.` });
  }

  async function reindexWorkspace(): Promise<void> {
    if (!options.context) {
      bus.emit({ type: "status", message: "O Context Engine não está ativo nesta sessão." });
      return;
    }
    try {
      const report = await options.context.reindex();
      const seconds = (report.durationMs / 1000).toFixed(1);
      bus.emit({
        type: "status",
        message: `Indexação concluída em ${seconds}s: ${report.scanned} arquivos verificados, ${report.updated} atualizados, ${report.removed} removidos, ${report.failed.length} com falha.`,
        // Sem falhas, é só um aviso de rotina: não precisa ficar na conversa.
        transient: report.failed.length === 0,
      });
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      bus.emit({ type: "status", message: `Falha ao indexar: ${reason}` });
    }
  }

  function compactHistory(): void {
    if (refuseWhileBusy()) return;
    const before = estimateHistoryTokens(history);
    history = omitOldToolOutputs(history);
    const after = estimateHistoryTokens(history);
    bus.emit({ type: "status", message: `Histórico compactado: ${before} para ${after} tokens.` });
  }

  startSession();
  return {
    bus,
    sendUserMessage,
    cancelTurn,
    notifyUserActivity: () => options.modelLifecycle?.notifyActivity(),
    resolveApproval: approvals.resolve,
    toolContextBase,
    newSession: () => {
      if (!refuseWhileBusy()) startSession();
    },
    resumeSession,
    listSessions: () => options.sessionStore.listSessions(options.workspace, SESSION_LIST_LIMIT),
    selectProvider,
    getStatus: () => ({
      sessionId,
      workspace: options.workspace,
      provider: choice,
      modelId: currentProvider().id,
      isBusy: turn !== null,
    }),
    getUsageTotals: () => usageTotals,
    getMcpServers: () => options.mcpServers?.() ?? [],
    getContextStats: () => options.context?.stats() ?? null,
    getLastContext: () => contextSession.lastReferences(),
    reindexWorkspace,
    listMemories: memoryActions.list,
    addMemory: memoryActions.add,
    setMemoryStatus: memoryActions.setStatus,
    editMemory: memoryActions.edit,
    forgetMemory: memoryActions.forget,
    compactHistory,
    listAgents: () => options.agents?.list() ?? [],
    getAgentWarnings: () => options.agents?.warnings ?? [],
    getPermissions: permissions.list,
    setPermission: permissions.set,
    resetPermissions: permissions.reset,
    shutdown: async () => {
      cancelTurn();
      await turn?.done;
    },
  };
}
