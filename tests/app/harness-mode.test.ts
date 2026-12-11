import { afterEach, describe, expect, test } from "bun:test";
import { join } from "node:path";
import { assembleHarness } from "../../src/app/assemble-harness.ts";
import { resolveSimePaths } from "../../src/config/paths.ts";
import type { HarnessMode, SimeConfig } from "../../src/config/schema.ts";
import { openMemoryStore } from "../../src/memory/memory-store.ts";
import type { ChatMessage } from "../../src/providers/types.ts";
import { createSqliteSessionStore } from "../../src/sessions/sqlite-store.ts";
import { callStep, scripted, textStep } from "../agents/support.ts";
import { createFakeEngine } from "../fake-context-engine.ts";
import { makeWorkspace } from "../helpers.ts";

type Request = { messages: readonly unknown[]; tools: readonly string[] };

const closers: (() => void | Promise<void>)[] = [];
afterEach(async () => {
  for (const close of closers.splice(0)) await close();
});

function config(mode: HarnessMode): SimeConfig {
  return {
    version: 1,
    runtime: { build: "b1", variant: "cpu", serverBinary: "/bin/false" },
    localModel: {
      id: "fake",
      file: "fake.gguf",
      contextTokens: 16_384,
      gpuLayers: 0,
      idleUnloadSeconds: 30,
      parallelSlots: 1,
    },
    remote: { provider: "anthropic", model: "x", effort: "high", consent: "deny" },
    permissions: { extraReadRoots: [] },
    harness: { mode },
  };
}

/** Harness montado como a tela monta, com provedor roteirizado e `SIME_HOME` temporário. */
async function build(mode: HarnessMode, steps: Parameters<typeof scripted>[0]) {
  const home = makeWorkspace();
  const paths = resolveSimePaths({ SIME_HOME: home });
  const requests: Request[] = [];
  const memory = openMemoryStore(join(home, "memory.db"));
  const sessionStore = createSqliteSessionStore(join(home, "sessions.db"));
  const harness = await assembleHarness({
    paths,
    config: config(mode),
    credentials: { anthropicApiKey: "falsa" },
    workspace: makeWorkspace(),
    localProviders: { local: scripted(steps, requests) },
    context: {
      engine: createFakeEngine(),
      memory,
      warnings: [],
      stop: async () => {},
      close: async () => {},
      releaseEmbeddings: async () => {},
    },
    sessionStore,
  });
  closers.push(async () => {
    await harness.shutdown();
    sessionStore.close();
    memory.close();
  });
  return { harness, requests };
}

const userText = (request: Request | undefined): string => {
  const messages = (request?.messages ?? []) as ChatMessage[];
  return messages.find((message) => message.role === "user")?.content ?? "";
};
const systemText = (request: Request | undefined): string => {
  const first = (request?.messages ?? [])[0] as ChatMessage | undefined;
  return first?.role === "system" ? first.content : "";
};

describe("modo orchestrator (ADR 0011)", () => {
  test("orquestrador só com as ferramentas dele; dossiê vai junto da delegação do turno e só dele", async () => {
    const { harness, requests } = await build("orchestrator", [
      callStep("gather_context", { question: "onde está a?" }),
      textStep("## Fatos\n- `src/a.ts:1`: define a"),
      callStep("delegate_task", { agent: "explorer", task: "explique a" }),
      textStep("explorado"),
      textStep("resposta final"),
      callStep("delegate_task", { agent: "explorer", task: "outra coisa" }),
      textStep("explorado de novo"),
      textStep("fim"),
    ]);
    await harness.sendUserMessage("onde está a?");
    const [main, contextualizer, , explorer] = requests;
    expect([...(main?.tools ?? [])].sort()).toEqual([
      "delegate_task",
      "gather_context",
      "recall",
      "remember",
      "run_plan",
    ]);
    // Sem contexto automático na mensagem nem visão do projeto no prompt.
    expect(userText(main)).toBe("onde está a?");
    expect(systemText(main)).not.toContain("Visão do projeto");
    // O agente de contexto recebe a recuperação automática e não pode delegar.
    expect(contextualizer?.tools).toContain("find_symbol");
    expect(contextualizer?.tools).not.toContain("delegate_task");
    expect(contextualizer?.tools).not.toContain("gather_context");
    expect(userText(contextualizer)).toContain("<contexto_recuperado>");
    expect(userText(explorer)).toContain("Dossiê do projeto");
    expect(userText(explorer)).toContain("src/a.ts:1");
    expect(explorer?.tools).not.toContain("delegate_task");

    await harness.sendUserMessage("e agora?");
    const secondExplorer = requests[6];
    expect(userText(secondExplorer)).toStartWith("outra coisa");
    expect(userText(secondExplorer)).not.toContain("Dossiê do projeto");
  });

  test("especialistas continuam aprovados pelas permissões da sessão", async () => {
    const { harness } = await build("orchestrator", []);
    const tools = harness.getPermissions().map((entry) => entry.tool);
    expect(tools).toContain("write_file");
    expect(tools).toContain("run_command");
  });
});

describe("modo single", () => {
  test("mantém todas as ferramentas, o contexto na mensagem e a equipe sem o agente interno", async () => {
    const { harness, requests } = await build("single", [textStep("ok")]);
    await harness.sendUserMessage("onde está a?");
    const [main] = requests;
    expect(main?.tools).toContain("read_file");
    expect(main?.tools).toContain("delegate_task");
    expect(main?.tools).not.toContain("gather_context");
    expect(userText(main)).toStartWith("<contexto_recuperado>");
    expect(systemText(main)).toContain("## Equipe de agentes");
    expect(systemText(main)).not.toContain("contextualizer");
  });
});
