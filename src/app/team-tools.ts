import { createAgentRunner, MAX_DELEGATION_DEPTH } from "../agents/agent-runner.ts";
import { describeAgentsForPrompt } from "../agents/catalog.ts";
import type { AgentCatalog, AgentRunner } from "../agents/types.ts";
import type { ContextEngine } from "../context/engine-types.ts";
import type { Harness } from "../harness/types.ts";
import type { ModelProvider } from "../providers/types.ts";
import { createPlan } from "../tasks/planner.ts";
import { executePlan } from "../tasks/task-executor.ts";
import { createDelegateTool } from "../tools/delegate-tool.ts";
import { createPlanTool } from "../tools/plan-tool.ts";
import { createToolRegistry, type RegisteredTool } from "../tools/registry.ts";
import { createValidator } from "../validation/create-validator.ts";

/** Orçamentos dos subagentes e do planner, em tokens; o modelo local tem 16k de janela. */
const AGENT_CONTEXT_BUDGET_TOKENS = 2500;
const PLANNER_OVERVIEW_TOKENS = 800;
/** Profundidade dos agentes criados pela conversa principal (que é a profundidade 0). */
const TOP_LEVEL_CHILD_DEPTH = 1;

export type TeamToolsRequest = Readonly<{
  catalog: AgentCatalog;
  /** Ferramentas da sessão sem as de delegação; o runner filtra pelo allowlist de cada agente. */
  baseTools: readonly RegisteredTool[];
  providers: Readonly<{ local: ModelProvider; remote?: ModelProvider }>;
  context?: ContextEngine;
  workspace: string;
  /** O harness nasce depois das ferramentas; os callbacks só rodam com ele pronto. */
  getHarness: () => Harness;
}>;

function createLazyRunner(request: TeamToolsRequest, delegationTools: DelegationFactory) {
  let runner: AgentRunner | undefined;
  return (): AgentRunner => {
    const harness = request.getHarness();
    runner ??= createAgentRunner({
      catalog: request.catalog,
      tools: request.baseTools,
      providers: request.providers,
      bus: harness.bus,
      toolContext: harness.toolContextBase(),
      maxDepth: MAX_DELEGATION_DEPTH,
      contextBudgetTokens: AGENT_CONTEXT_BUDGET_TOKENS,
      createDelegationTools: delegationTools,
      ...(request.context ? { context: request.context } : {}),
    });
    return runner;
  };
}

type DelegationFactory = (childDepth: number) => readonly RegisteredTool[];

function createPlanToolFor(
  request: TeamToolsRequest,
  runAgent: AgentRunner,
  childDepth: number,
): RegisteredTool {
  const knownAgents = request.catalog
    .list()
    .map((agent) => ({ id: agent.id, description: agent.description }));
  const baseRegistry = createToolRegistry(request.baseTools);
  return createPlanTool({
    plan: (goal, signal) =>
      createPlan({
        provider: request.providers.local,
        goal,
        overview: request.context?.overview(PLANNER_OVERVIEW_TOKENS) ?? "",
        knownAgents,
        signal,
      }),
    execute: (plan, signal) => {
      const harness = request.getHarness();
      const toolContext = { ...harness.toolContextBase(), signal };
      return executePlan({
        plan,
        planId: crypto.randomUUID(),
        runAgent,
        bus: harness.bus,
        signal,
        depth: childDepth,
        validate: createValidator({
          workspaceRoot: request.workspace,
          provider: request.providers.local,
          getAgent: (id) => request.catalog.get(id),
          executeTool: (name, input) => baseRegistry.execute(name, input, toolContext),
          bus: harness.bus,
          signal,
        }),
      });
    },
  });
}

/** `delegate_task` e `run_plan` da conversa principal (SPEC §9: delegação e grafo de tarefas). */
export function createTeamTools(request: TeamToolsRequest): RegisteredTool[] {
  const delegationTools: DelegationFactory = (childDepth) => {
    const runAgent: AgentRunner = (agentRequest) => getRunner()(agentRequest);
    return [
      createDelegateTool({ runAgent, catalog: request.catalog, depth: childDepth }),
      createPlanToolFor(request, runAgent, childDepth),
    ];
  };
  const getRunner = createLazyRunner(request, delegationTools);
  return [...delegationTools(TOP_LEVEL_CHILD_DEPTH)];
}

/** Seção do prompt do orquestrador com a equipe disponível. */
export function describeTeamForPrompt(catalog: AgentCatalog): string {
  return `## Equipe de agentes\n\n${describeAgentsForPrompt(catalog)}`;
}
