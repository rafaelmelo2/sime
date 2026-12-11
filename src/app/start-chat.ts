import { homedir } from "node:os";
import { resolve } from "node:path";
import { renderChat } from "../cli/render-chat.tsx";
import type { SimePaths } from "../config/paths.ts";
import type { Credentials, SimeConfig } from "../config/schema.ts";
import type { SimeEvent } from "../events/types.ts";
import { startMcpRuntime } from "../mcp/mcp-runtime.ts";
import type { ModelManager } from "../models/model-manager.ts";
import { createSqliteSessionStore } from "../sessions/sqlite-store.ts";
import { assembleHarness } from "./assemble-harness.ts";
import { startContextRuntime } from "./context-runtime.ts";
import { exitOnSignals, once } from "./exit-signals.ts";
import { createConfiguredModelManager, createManagedProviders } from "./model-manager-runtime.ts";
import { openRunInstance, type RunInstance } from "./run-instance.ts";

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
 * Ao sair, o servidor de chat compartilhado só é desligado se esta for a última tela (ADR 0008).
 */
export async function startChat(request: ChatRequest): Promise<void> {
  process.stdout.write("Iniciando o modelo local e o índice do projeto...\n");
  let emit: (event: SimeEvent) => void = () => {};
  const instance = openRunInstance(request.paths);
  const manager = await createConfiguredModelManager(
    request.paths,
    request.config,
    instance,
    (event) => emit(event),
  );
  const cleanups: Array<() => Promise<void> | void> = [];
  const stopAll = once(async () => {
    // A lease sai primeiro: assim duas telas fechando juntas não esperam uma pela outra.
    instance.close();
    for (const cleanup of cleanups) await cleanup();
    await manager.release();
  });
  exitOnSignals(stopAll);
  try {
    await runChat(request, manager, instance, cleanups, (next) => {
      emit = next;
    });
  } finally {
    await stopAll();
  }
}

async function runChat(
  request: ChatRequest,
  manager: ModelManager,
  instance: RunInstance,
  cleanups: Array<() => Promise<void> | void>,
  setEmit: (emit: (event: SimeEvent) => void) => void,
): Promise<void> {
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
      onWarning: (message) => emit({ type: "status", message }),
    }),
    startMcpRuntime({
      configFile: request.paths.mcpFile,
      logsDir: request.paths.logs,
      onWarning: (message) => mcpWarnings.push(message),
    }),
  ]);
  cleanups.push(
    () => context.stop(),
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
      pauseTurn: manager.pauseTurn,
      notifyActivity: manager.notifyActivity,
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
  await renderChat(harness);
}
