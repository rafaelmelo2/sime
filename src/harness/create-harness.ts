import { createEventBus } from "../events/bus.ts";
import { redactSecrets } from "../events/redact.ts";
import { PERSISTED_EVENT_TYPES, type TranscriptEntry } from "../events/types.ts";
import type { ChatMessage, ModelProvider } from "../providers/types.ts";
import { rebuildMessages } from "../sessions/replay.ts";
import type { SessionStore } from "../sessions/types.ts";
import type { ToolRegistry } from "../tools/types.ts";
import { runTurn, TurnFailedError } from "./agent-loop.ts";
import { createApprovalBroker } from "./approvals.ts";
import type { Harness, ProviderChoice } from "./types.ts";

const SESSION_LIST_LIMIT = 50;

export type HarnessOptions = Readonly<{
  workspace: string;
  sessionStore: SessionStore;
  providers: Readonly<{ local: ModelProvider; remote?: ModelProvider }>;
  registry: ToolRegistry;
  systemPrompt: string;
  readRoots: readonly string[];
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
  const approvals = createApprovalBroker(bus);
  let sessionId = "";
  let history: ChatMessage[] = [];
  let choice: ProviderChoice = "local";
  let turn: Turn | null = null;

  bus.onAny((event) => {
    if (PERSISTED_EVENT_TYPES.has(event.type))
      options.sessionStore.append(sessionId, redactSecrets(event));
  });

  function startSession(): void {
    sessionId = options.sessionStore.createSession(options.workspace).id;
    history = [];
    bus.emit({ type: "session.created", sessionId, workspace: options.workspace });
  }

  function currentProvider(): ModelProvider {
    return choice === "remote" && options.providers.remote
      ? options.providers.remote
      : options.providers.local;
  }

  async function execute(controller: AbortController): Promise<void> {
    const toolContext = {
      workspaceRoot: options.workspace,
      readRoots: options.readRoots,
      signal: controller.signal,
      requestApproval: approvals.request,
    };
    const messages: ChatMessage[] = [{ role: "system", content: options.systemPrompt }, ...history];
    try {
      history.push(
        ...(await runTurn({
          provider: currentProvider(),
          registry: options.registry,
          messages,
          toolContext,
          bus,
        })),
      );
    } catch (error) {
      if (error instanceof TurnFailedError) history.push(...error.newMessages);
      bus.emit({
        type: "turn.failed",
        message: error instanceof Error ? error.message : String(error),
      });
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

  startSession();
  return {
    bus,
    sendUserMessage,
    cancelTurn,
    resolveApproval: approvals.resolve,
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
    shutdown: async () => {
      cancelTurn();
      await turn?.done;
    },
  };
}
