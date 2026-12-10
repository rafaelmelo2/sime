import systemPrompt from "../../prompts/system.md" with { type: "text" };
import { loadAgentCatalog } from "../agents/catalog.ts";
import type { SimePaths } from "../config/paths.ts";
import type { Credentials, SimeConfig } from "../config/schema.ts";
import { createHarness } from "../harness/create-harness.ts";
import type { Harness } from "../harness/types.ts";
import { openPolicyStore } from "../permissions/policy-store.ts";
import { createAnthropicProvider } from "../providers/anthropic.ts";
import type { ModelProvider } from "../providers/types.ts";
import type { SessionStore } from "../sessions/types.ts";
import { createSessionTools } from "../tools/index.ts";
import { createToolRegistry } from "../tools/registry.ts";
import type { ContextRuntime } from "./context-runtime.ts";
import { createTeamTools, describeTeamForPrompt } from "./team-tools.ts";

/** Nomes que os agentes podem pedir no frontmatter além das ferramentas da sessão. */
const DELEGATION_TOOL_NAMES = ["delegate_task", "run_plan"] as const;

export type AssembleRequest = Readonly<{
  paths: SimePaths;
  config: SimeConfig;
  credentials: Credentials;
  workspace: string;
  /** Modelos locais do Model Manager: o principal e, se configurado, o forte (SPEC §10, nível 2). */
  localProviders: Readonly<{ local: ModelProvider; strong?: ModelProvider }>;
  context: ContextRuntime;
  sessionStore: SessionStore;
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
  const baseTools = createSessionTools({
    engine: request.context.engine,
    memory: request.context.memory,
    workspace: request.workspace,
    getSessionId: () => harness?.getStatus().sessionId ?? "",
    onMemoryChanged: (change) => harness?.bus.emit({ type: "memory.updated", ...change }),
  });
  const catalog = await loadAgentCatalog({
    userAgentsDir: request.paths.agents,
    knownTools: [...baseTools.map((tool) => tool.name), ...DELEGATION_TOOL_NAMES],
  });
  const providers = {
    ...request.localProviders,
    remote: createAnthropicProvider({
      apiKey: request.credentials.anthropicApiKey,
      model: request.config.remote.model,
      effort: request.config.remote.effort,
    }),
  };
  const teamTools = createTeamTools({
    catalog,
    baseTools,
    providers,
    cloudConsent: request.config.remote.consent,
    context: request.context.engine,
    workspace: request.workspace,
    getHarness,
  });
  harness = createHarness({
    workspace: request.workspace,
    sessionStore: request.sessionStore,
    providers,
    registry: createToolRegistry([...baseTools, ...teamTools]),
    systemPrompt: `${systemPrompt}\n\n${describeTeamForPrompt(catalog)}`,
    readRoots: request.config.permissions.extraReadRoots,
    context: request.context.engine,
    memory: request.context.memory,
    budget: { contextTokens: request.config.localModel.contextTokens },
    agents: catalog,
    policy: openPolicyStore(request.paths.permissionsFile),
  });
  return harness;
}
