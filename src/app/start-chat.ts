import { homedir } from "node:os";
import { resolve } from "node:path";
import { renderChat } from "../cli/render-chat.tsx";
import type { SimePaths } from "../config/paths.ts";
import type { Credentials, SimeConfig } from "../config/schema.ts";
import type { SimeEvent } from "../events/types.ts";
import { createSqliteSessionStore } from "../sessions/sqlite-store.ts";
import { assembleHarness } from "./assemble-harness.ts";
import { startContextRuntime } from "./context-runtime.ts";
import { startConfiguredServer } from "./local-runtime.ts";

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
    const harness = await assembleHarness({ ...request, server, context, sessionStore });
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
