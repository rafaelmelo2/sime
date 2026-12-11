import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createAgentRunner } from "../../src/agents/agent-runner.ts";
import { loadAgentCatalog } from "../../src/agents/catalog.ts";
import type { AgentCatalog, AgentRunner } from "../../src/agents/types.ts";
import { createEventBus } from "../../src/events/bus.ts";
import type { SimeEvent } from "../../src/events/types.ts";
import type { ModelProvider, ProviderStreamEvent } from "../../src/providers/types.ts";
import { createSessionToolRegistry } from "../../src/tools/index.ts";
import type { RegisteredTool } from "../../src/tools/registry.ts";
import { createFakeEngine } from "../fake-context-engine.ts";
import { makeContext, makeWorkspace } from "../helpers.ts";

const usage = { inputTokens: 1, outputTokens: 1, cacheWriteTokens: 0, cacheReadTokens: 0 };

export const textStep = (text: string): ProviderStreamEvent[] => [
  { kind: "text", text },
  { kind: "done", stopReason: "end_turn", usage },
];

export const callStep = (name: string, input: unknown): ProviderStreamEvent[] => [
  { kind: "tool_call", call: { id: "c1", name, input } },
  { kind: "done", stopReason: "tool_use", usage },
];

export function scripted(
  steps: ProviderStreamEvent[][],
  requests: { messages: readonly unknown[]; tools: readonly string[] }[] = [],
  id = "fake",
): ModelProvider {
  let call = 0;
  return {
    id,
    kind: "local",
    maxOutputTokens: 4096,
    streamChat: async function* (request) {
      requests.push({ messages: request.messages, tools: request.tools.map((t) => t.name) });
      for (const event of steps[call++] ?? []) yield event;
    },
  };
}

/** Nomes reais das ferramentas de sessão, com motor e memória falsos. */
export function realToolNames(): string[] {
  const registry = createSessionToolRegistry({
    engine: createFakeEngine(),
    memory: { recall: () => [], remember: () => ({}) } as never,
    workspace: "/tmp",
    getSessionId: () => "s",
    onMemoryChanged: () => {},
    web: { searchProvider: { search: async () => [] } },
  });
  return registry.specs().map((spec) => spec.name);
}

export function agentFile(id: string, tools: readonly string[], model = "local"): string {
  const toolLines = tools.map((tool) => `  - ${tool}`).join("\n");
  return `---\nid: ${id}\nname: ${id}\ndescription: "teste"\ntools:\n${toolLines}\nmodel: ${model}\n---\nPrompt de ${id}.\n`;
}

function writeUserAgents(files: Record<string, string>): string {
  const dir = join(makeWorkspace(), "agents");
  mkdirSync(dir);
  for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text);
  return dir;
}

export async function makeCatalog(
  extraTools: readonly string[] = [],
  userAgents: Record<string, string> = {},
): Promise<AgentCatalog> {
  return loadAgentCatalog({
    userAgentsDir: writeUserAgents(userAgents),
    knownTools: [...realToolNames(), ...extraTools],
  });
}

export async function makeRunner(options: {
  provider: ModelProvider;
  tools?: readonly RegisteredTool[];
  remote?: ModelProvider;
  strong?: ModelProvider;
  keepUsageEvents?: boolean;
  maxDepth?: number;
  userAgents?: Record<string, string>;
  withEngine?: ReturnType<typeof createFakeEngine>;
  createDelegationTools?: (depth: number) => readonly RegisteredTool[];
}): Promise<{ runner: AgentRunner; events: SimeEvent[]; catalog: AgentCatalog }> {
  const bus = createEventBus();
  const events: SimeEvent[] = [];
  bus.onAny((event) => {
    if (event.type === "turn.activity") return; // status de andamento: coberto nos testes do harness
    if (options.keepUsageEvents || event.type !== "usage.recorded") events.push(event);
  });
  const catalog = await makeCatalog(["delegate_task", "run_plan"], options.userAgents);
  const { signal: _signal, ...toolContext } = makeContext(makeWorkspace());
  const runner = createAgentRunner({
    catalog,
    tools: options.tools ?? [],
    providers: { local: options.provider, strong: options.strong, remote: options.remote },
    bus,
    toolContext,
    context: options.withEngine,
    maxDepth: options.maxDepth ?? 2,
    contextBudgetTokens: 500,
    createDelegationTools: options.createDelegationTools,
  });
  return { runner, events, catalog };
}
