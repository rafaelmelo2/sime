import orchestratorPrompt from "../../prompts/orchestrator.md" with { type: "text" };
import systemPrompt from "../../prompts/system.md" with { type: "text" };
import { loadAgentCatalog } from "../agents/catalog.ts";
import type { AgentCatalog } from "../agents/types.ts";
import type { SimePaths } from "../config/paths.ts";
import {
  type Credentials,
  DEFAULT_HARNESS_MODE,
  type HarnessMode,
  type SimeConfig,
} from "../config/schema.ts";
import { createHarness, type ModelLifecycle } from "../harness/create-harness.ts";
import type { Harness } from "../harness/types.ts";
import type { McpRuntime } from "../mcp/mcp-runtime.ts";
import { openPolicyStore } from "../permissions/policy-store.ts";
import { createAnthropicProvider } from "../providers/anthropic.ts";
import type { ModelProvider } from "../providers/types.ts";
import type { SessionStore } from "../sessions/types.ts";
import { createSessionTools } from "../tools/index.ts";
import { createToolRegistry, type RegisteredTool } from "../tools/registry.ts";
import { WEB_SEARCH_TOOL_NAME } from "../tools/web-tools.ts";
import { browserExecutablePath } from "../web/browser-build.ts";
import { createSearxngProvider } from "../web/searxng.ts";
import type { ContextRuntime } from "./context-runtime.ts";
import {
  createTeamTools,
  describeTeamForPrompt,
  describeUserAgentsForPrompt,
} from "./team-tools.ts";

/**
 * Nomes que os agentes podem pedir no frontmatter além das ferramentas da sessão.
 * `web_search` entra sempre: sem SearXNG configurado ela não existe, mas o agente
 * pesquisador continua válido e o runner só entrega as ferramentas que existem.
 */
const EXTRA_TOOL_NAMES = ["delegate_task", "run_plan", WEB_SEARCH_TOOL_NAME] as const;

/** Ferramentas próprias do orquestrador além das de equipe (ADR 0011, decisão 1). */
const ORCHESTRATOR_OWN_TOOLS: ReadonlySet<string> = new Set(["remember", "recall"]);

type MainSetup = Readonly<{
  registry: RegisteredTool[];
  prompt: string;
  /** Falso no orquestrador: o contexto é do `contextualizer`, não da mensagem. */
  automaticContext: boolean;
}>;

/** Ferramentas e prompt da conversa principal conforme `harness.mode`. */
function mainSetup(
  mode: HarnessMode,
  tools: Readonly<{ base: readonly RegisteredTool[]; team: readonly RegisteredTool[] }>,
  catalog: AgentCatalog,
): MainSetup {
  if (mode === "single")
    return {
      registry: [...tools.base, ...tools.team],
      prompt: `${systemPrompt}\n\n${describeTeamForPrompt(catalog)}`,
      automaticContext: true,
    };
  const own = tools.base.filter((tool) => ORCHESTRATOR_OWN_TOOLS.has(tool.name));
  // Os agentes embutidos já estão no prompt do orquestrador; só os do usuário entram na lista.
  const userTeam = describeUserAgentsForPrompt(catalog);
  return {
    registry: [...tools.team, ...own],
    prompt: userTeam ? `${orchestratorPrompt.trim()}\n\n${userTeam}` : orchestratorPrompt.trim(),
    automaticContext: false,
  };
}

export type AssembleRequest = Readonly<{
  paths: SimePaths;
  config: SimeConfig;
  credentials: Credentials;
  workspace: string;
  /** Modelos locais do Model Manager: o principal e, se configurado, o forte (SPEC §10, nível 2). */
  localProviders: Readonly<{
    local: ModelProvider;
    strong?: ModelProvider;
    long?: ModelProvider;
  }>;
  context: ContextRuntime;
  sessionStore: SessionStore;
  /** Servidores MCP do usuário (SPEC §18, Fase 5); as ferramentas deles entram como as nativas. */
  mcp?: McpRuntime;
  /** Fila entre telas e aviso de digitação do Model Manager (ADR 0008). */
  modelLifecycle?: ModelLifecycle;
}>;

/**
 * Monta o harness da conversa: ferramentas da sessão, equipe de agentes, política
 * de permissões e provedores. O registry nasce antes do harness; os callbacks o
 * alcançam pela referência preenchida logo depois.
 */
export async function assembleHarness(request: AssembleRequest): Promise<Harness> {
  let harness: Harness | undefined;
  const getHarness = (): Harness => {
    if (!harness) throw new Error("Harness usado antes de ser criado (bug de montagem).");
    return harness;
  };
  const searxngUrl = request.config.web?.searxngUrl;
  const baseTools = createSessionTools({
    engine: request.context.engine,
    memory: request.context.memory,
    workspace: request.workspace,
    getSessionId: () => harness?.getStatus().sessionId ?? "",
    onMemoryChanged: (change) => harness?.bus.emit({ type: "memory.updated", ...change }),
    web: {
      searchProvider: searxngUrl ? createSearxngProvider(searxngUrl) : undefined,
      browserExecutable: browserExecutablePath(request.paths.runtime),
    },
  }).concat(request.mcp?.tools() ?? []);
  const catalog = await loadAgentCatalog({
    userAgentsDir: request.paths.agents,
    knownTools: [...baseTools.map((tool) => tool.name), ...EXTRA_TOOL_NAMES],
  });
  const providers = {
    ...request.localProviders,
    remote: createAnthropicProvider({
      apiKey: request.credentials.anthropicApiKey,
      model: request.config.remote.model,
      effort: request.config.remote.effort,
    }),
  };
  const mode = request.config.harness?.mode ?? DEFAULT_HARNESS_MODE;
  const teamTools = createTeamTools({
    catalog,
    baseTools,
    providers,
    cloudConsent: request.config.remote.consent,
    context: request.context.engine,
    workspace: request.workspace,
    getHarness,
    mode,
  });
  const main = mainSetup(mode, { base: baseTools, team: teamTools }, catalog);
  harness = createHarness({
    workspace: request.workspace,
    sessionStore: request.sessionStore,
    providers,
    registry: createToolRegistry(main.registry),
    permissionRegistry: createToolRegistry([...baseTools, ...teamTools]),
    automaticContext: main.automaticContext,
    systemPrompt: main.prompt,
    readRoots: request.config.permissions.extraReadRoots,
    context: request.context.engine,
    memory: request.context.memory,
    budget: { contextTokens: request.config.localModel.contextTokens },
    agents: catalog,
    policy: openPolicyStore(request.paths.permissionsFile),
    mcpServers: () => request.mcp?.servers() ?? [],
    ...(request.modelLifecycle ? { modelLifecycle: request.modelLifecycle } : {}),
  });
  return harness;
}
