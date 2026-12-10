import systemPrompt from "../../prompts/system.md" with { type: "text" };
import { renderChat } from "../cli/render-chat.tsx";
import type { SimePaths } from "../config/paths.ts";
import type { Credentials, SimeConfig } from "../config/schema.ts";
import { createHarness } from "../harness/create-harness.ts";
import { createAnthropicProvider } from "../providers/anthropic.ts";
import { createSqliteSessionStore } from "../sessions/sqlite-store.ts";
import { createDefaultToolRegistry } from "../tools/index.ts";
import { createLocalProvider, startConfiguredServer } from "./local-runtime.ts";

export type ChatRequest = Readonly<{
  paths: SimePaths;
  config: SimeConfig;
  credentials: Credentials;
  workspace: string;
}>;

/** Abre o chat: sobe o runtime local, monta o harness e entrega o terminal ao Ink. */
export async function startChat(request: ChatRequest): Promise<void> {
  process.stdout.write("Iniciando o modelo local...\n");
  const server = await startConfiguredServer(request.paths, request.config);
  const sessionStore = createSqliteSessionStore(request.paths.sessionsDb);
  const stopAll = async () => {
    await server.stop();
    sessionStore.close();
  };
  process.once("SIGTERM", () => void stopAll().then(() => process.exit(0)));
  try {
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
      registry: createDefaultToolRegistry(),
      systemPrompt,
      readRoots: request.config.permissions.extraReadRoots,
    });
    await renderChat(harness);
  } finally {
    await stopAll();
  }
}
