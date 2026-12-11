import { homedir } from "node:os";
import { resolve } from "node:path";
import { renderChat } from "../cli/render-chat.tsx";
import type { SimePaths } from "../config/paths.ts";
import type { Credentials, SimeConfig } from "../config/schema.ts";
import type { SimeEvent } from "../events/types.ts";
import type { Harness } from "../harness/types.ts";
import { startMcpRuntime } from "../mcp/mcp-runtime.ts";
import type { ModelManager } from "../models/model-manager.ts";
import { createSqliteSessionStore } from "../sessions/sqlite-store.ts";
import { assembleHarness } from "./assemble-harness.ts";
import { type ContextRuntime, startContextRuntime } from "./context-runtime.ts";
import { createShutdown, exitOnSignals } from "./exit-signals.ts";
import { createConfiguredModelManager, createManagedProviders } from "./model-manager-runtime.ts";
import { openRunInstance, type RunInstance } from "./run-instance.ts";
import { handOffServerRelease } from "./server-release.ts";

export type ChatRequest = Readonly<{
  paths: SimePaths;
  config: SimeConfig;
  credentials: Credentials;
  workspace: string;
}>;

/** Home e raiz do disco são grandes demais para indexar sem o usuário pedir (/context reindex). */
function shouldAutoIndex(workspace: string): boolean {
  const target = resolve(workspace);
  return target !== resolve(homedir()) && target !== "/";
}

/**
 * Abre o chat: sobe o runtime local e o contexto, monta o harness e entrega o terminal ao Ink.
 * Ao sair, os servidores compartilhados só são desligados se esta for a última tela (ADR 0008),
 * por um processo solto do terminal: a tela sai sem esperar o slot salvar e os servidores caírem.
 */
export async function startChat(request: ChatRequest): Promise<void> {
  // Antes de o harness existir, os eventos do Model Manager ficam guardados: o último estado
  // do modelo (ex.: "já carregado por outra tela") vai para a tela quando ela assinar.
  const early = createEarlyEvents();
  let emit: (event: SimeEvent) => void = early.record;
  const instance = openRunInstance(request.paths);
  const cleanups: Array<() => Promise<void> | void> = [];
  let manager: ModelManager | null = null;
  const contextRef: { current: ContextRuntime | null } = { current: null };
  // A lease sai primeiro: assim duas telas fechando juntas não esperam uma pela outra.
  const stopAll = createShutdown({
    closeInstance: () => instance.close(),
    handOffServers: () => handOffServerRelease(request.paths, instance.registry),
    silenceEvents: () => {
      emit = () => {};
    },
    detach: () => manager?.detach(),
    cleanups,
    releaseModels: async () => {
      await Promise.all([manager?.release(), contextRef.current?.releaseEmbeddings()]);
    },
  });
  exitOnSignals(stopAll);
  try {
    // A tela abre já e mostra "Iniciando…" enquanto o modelo e o índice sobem.
    await renderChat(async () => {
      const created = await createConfiguredModelManager(
        request.paths,
        request.config,
        instance,
        (event) => emit(event),
      );
      manager = created;
      const harness = await runChat(request, created, instance, cleanups, contextRef, (next) => {
        emit = next;
      });
      return { harness, initialEvents: early.snapshot() };
    });
  } finally {
    await stopAll();
  }
}

/** Guarda o último evento de modelo emitido antes de a tela existir. */
function createEarlyEvents() {
  let lastModel: SimeEvent | null = null;
  return {
    record: (event: SimeEvent) => {
      if (event.type.startsWith("model.")) lastModel = event;
    },
    snapshot: (): readonly SimeEvent[] => (lastModel ? [lastModel] : []),
  };
}

async function runChat(
  request: ChatRequest,
  manager: ModelManager,
  instance: RunInstance,
  cleanups: Array<() => Promise<void> | void>,
  contextRef: { current: ContextRuntime | null },
  setEmit: (emit: (event: SimeEvent) => void) => void,
): Promise<Harness> {
  let emit: (event: SimeEvent) => void = () => {};
  const mcpWarnings: string[] = [];
  const [, context, mcp] = await Promise.all([
    // Sobe (ou reaproveita) o modelo principal já: erro de runtime aparece antes do chat.
    manager.acquire("primary", "abertura do sime"),
    startContextRuntime({
      paths: request.paths,
      config: request.config,
      workspace: request.workspace,
      instance,
      watch: shouldAutoIndex(request.workspace) ? "auto" : "off",
      onProgress: (progress) => emit({ type: "index.progress", ...progress }),
      // Avisos do índice e dos embeddings em funcionamento: rodapé, não conversa.
      onWarning: (message) => emit({ type: "status", message, transient: true }),
    }),
    startMcpRuntime({
      configFile: request.paths.mcpFile,
      logsDir: request.paths.logs,
      onWarning: (message) => mcpWarnings.push(message),
    }),
  ]);
  contextRef.current = context;
  cleanups.push(
    () => context.close(),
    () => mcp.stop(),
  );
  const sessionStore = createSqliteSessionStore(request.paths.sessionsDb);
  cleanups.push(() => sessionStore.close());
  const harness = await assembleHarness({
    ...request,
    localProviders: createManagedProviders(manager),
    context,
    sessionStore,
    mcp,
    modelLifecycle: {
      beginTurn: manager.beginTurn,
      holdTurn: manager.holdTurn,
      pauseTurn: manager.pauseTurn,
      notifyActivity: manager.notifyActivity,
      setConversation: manager.setConversation,
    },
  });
  emit = (event) => harness.bus.emit(event);
  setEmit(emit);
  for (const message of [...context.warnings, ...mcpWarnings]) emit({ type: "status", message });
  if (shouldAutoIndex(request.workspace)) void harness.reindexWorkspace();
  else
    emit({
      type: "status",
      message: "Pasta muito ampla para indexar sozinho; use /context reindex.",
    });
  return harness;
}
