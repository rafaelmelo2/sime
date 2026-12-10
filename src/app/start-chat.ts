import { homedir } from "node:os";
import { resolve } from "node:path";
import systemPrompt from "../../prompts/system.md" with { type: "text" };
import { renderChat } from "../cli/render-chat.tsx";
import type { SimePaths } from "../config/paths.ts";
import type { Credentials, SimeConfig } from "../config/schema.ts";
import type { SimeEvent } from "../events/types.ts";
import { createHarness } from "../harness/create-harness.ts";
import type { Harness } from "../harness/types.ts";
import { createAnthropicProvider } from "../providers/anthropic.ts";
import { createSqliteSessionStore } from "../sessions/sqlite-store.ts";
import { createSessionToolRegistry } from "../tools/index.ts";
import { type ContextRuntime, startContextRuntime } from "./context-runtime.ts";
import { createLocalProvider, startConfiguredServer } from "./local-runtime.ts";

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

/** O registry nasce antes do harness; os callbacks o enxergam depois do `bind`. */
function createLateBoundTools(request: ChatRequest, context: ContextRuntime) {
  let harness: Harness | undefined;
  const registry = createSessionToolRegistry({
    engine: context.engine,
    memory: context.memory,
    workspace: request.workspace,
    getSessionId: () => harness?.getStatus().sessionId ?? "",
    onMemoryChanged: (change) => harness?.bus.emit({ type: "memory.updated", ...change }),
  });
  return { registry, bind: (created: Harness) => (harness = created) };
}

/** Abre o chat: sobe o runtime local e o contexto, monta o harness e entrega o terminal ao Ink. */
export async function startChat(request: ChatRequest): Promise<void> {
  process.stdout.write("Iniciando o modelo local e o índice do projeto...\n");
  let emit: (event: SimeEvent) => void = () => {};
  const [server, context] = await Promise.all([
    startConfiguredServer(request.paths, request.config),
    startContextRuntime({
      paths: request.paths,
      config: request.config,
      workspace: request.workspace,
      watch: shouldAutoIndex(request.workspace) ? "auto" : "off",
      onProgress: (progress) => emit({ type: "index.progress", ...progress }),
      onWarning: (message) => emit({ type: "status", message }),
    }),
  ]);
  const sessionStore = createSqliteSessionStore(request.paths.sessionsDb);
  const stopAll = async () => {
    await context.stop();
    await server.stop();
    sessionStore.close();
  };
  process.once("SIGTERM", () => void stopAll().then(() => process.exit(0)));
  try {
    const tools = createLateBoundTools(request, context);
    const harness = createHarness({
      workspace: request.workspace,
      sessionStore,
      providers: {
        local: createLocalProvider(server),
        remote: createAnthropicProvider({
          apiKey: request.credentials.anthropicApiKey,
          model: request.config.remote.model,
        }),
      },
      registry: tools.registry,
      systemPrompt,
      readRoots: request.config.permissions.extraReadRoots,
      context: context.engine,
      memory: context.memory,
      budget: { contextTokens: request.config.localModel.contextTokens },
    });
    tools.bind(harness);
    emit = (event) => harness.bus.emit(event);
    for (const message of context.warnings) emit({ type: "status", message });
    if (shouldAutoIndex(request.workspace)) void harness.reindexWorkspace();
    else
      emit({
        type: "status",
        message: "Pasta muito ampla para indexar sozinho; use /context reindex.",
      });
    await renderChat(harness);
  } finally {
    await stopAll();
  }
}
