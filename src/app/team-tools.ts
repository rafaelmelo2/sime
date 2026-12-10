import { createAgentRunner, MAX_DELEGATION_DEPTH } from "../agents/agent-runner.ts";
import { describeAgentsForPrompt } from "../agents/catalog.ts";
import type { AgentCatalog, AgentRunner } from "../agents/types.ts";
import type { CloudConsent } from "../config/schema.ts";
import type { ContextEngine } from "../context/engine-types.ts";
import { createCloudGate } from "../harness/cloud-gate.ts";
import type { Harness } from "../harness/types.ts";
import { createEscalationResolver } from "../orchestrator/escalation.ts";
import type { ModelProvider } from "../providers/types.ts";
import { createPlan } from "../tasks/planner.ts";
import { executePlan } from "../tasks/task-executor.ts";
import { createDelegateTool } from "../tools/delegate-tool.ts";
import { createPlanTool } from "../tools/plan-tool.ts";
import { createToolRegistry, type RegisteredTool } from "../tools/registry.ts";
import { createValidator } from "../validation/create-validator.ts";
import { createSupervisedAgentRunner } from "./supervised-agent.ts";

/** Orçamentos dos subagentes e do planner, em tokens; o modelo local tem 16k de janela. */
const AGENT_CONTEXT_BUDGET_TOKENS = 2500;
const PLANNER_OVERVIEW_TOKENS = 800;
/** Profundidade dos agentes criados pela conversa principal (que é a profundidade 0). */
const TOP_LEVEL_CHILD_DEPTH = 1;

export type TeamToolsRequest = Readonly<{
  catalog: AgentCatalog;
  /** Ferramentas da sessão sem as de delegação; o runner filtra pelo allowlist de cada agente. */
  baseTools: readonly RegisteredTool[];
  providers: Readonly<{ local: ModelProvider; strong?: ModelProvider; remote?: ModelProvider }>;
  /** Consentimento de envio à nuvem para a escalada automática (`remote.consent`). */
  cloudConsent: CloudConsent;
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

type EscalationFor = ReturnType<typeof createEscalationResolver>;

/** Validador por chamada, com o sinal do momento; ferramentas rodam no contexto do harness. */
function createValidateFactory(request: TeamToolsRequest) {
  const baseRegistry = createToolRegistry(request.baseTools);
  return (signal: AbortSignal) => {
    const harness = request.getHarness();
    const toolContext = { ...harness.toolContextBase(), signal };
    return createValidator({
      workspaceRoot: request.workspace,
      provider: request.providers.local,
      getAgent: (id) => request.catalog.get(id),
      executeTool: (name, input) => baseRegistry.execute(name, input, toolContext),
      bus: harness.bus,
      signal,
    });
  };
}

/** O gate guarda a decisão da sessão e escuta o bus: nasce uma vez, quando o harness já existe. */
function createEscalationFor(request: TeamToolsRequest): EscalationFor {
  let resolve: EscalationFor | undefined;
  return (agentId) => {
    if (!resolve) {
      const harness = request.getHarness();
      const base = harness.toolContextBase();
      const gate = createCloudGate({
        consent: request.cloudConsent,
        requestApproval: base.requestApproval,
        permissionFor: (tool, risk) => base.permissionFor?.(tool, risk) ?? "ask",
        bus: harness.bus,
      });
      resolve = createEscalationResolver({
        catalog: request.catalog,
        providers: request.providers,
        authorizeRemote: gate.authorize,
        bus: harness.bus,
      });
    }
    return resolve(agentId);
  };
}

function createPlanToolFor(
  request: TeamToolsRequest,
  runAgent: AgentRunner,
  childDepth: number,
  support: Readonly<{
    validate: ReturnType<typeof createValidateFactory>;
    escalationFor: EscalationFor;
  }>,
): RegisteredTool {
  const knownAgents = request.catalog
    .list()
    .map((agent) => ({ id: agent.id, description: agent.description }));
  return createPlanTool({
    plan: (goal, signal) =>
      createPlan({
        provider: request.providers.local,
        goal,
        overview: request.context?.overview(PLANNER_OVERVIEW_TOKENS) ?? "",
        knownAgents,
        signal,
      }),
    execute: (plan, signal) =>
      executePlan({
        plan,
        planId: crypto.randomUUID(),
        runAgent,
        bus: request.getHarness().bus,
        signal,
        depth: childDepth,
        validate: support.validate(signal),
        escalationFor: support.escalationFor,
      }),
  });
}

/** `delegate_task` e `run_plan` da conversa principal (SPEC §9: delegação e grafo de tarefas). */
export function createTeamTools(request: TeamToolsRequest): RegisteredTool[] {
  const support = {
    validate: createValidateFactory(request),
    escalationFor: createEscalationFor(request),
  };
  const delegationTools: DelegationFactory = (childDepth) => {
    const runAgent: AgentRunner = (agentRequest) => getRunner()(agentRequest);
    const supervised = createSupervisedAgentRunner({
      runAgent,
      createValidate: support.validate,
      escalationFor: support.escalationFor,
    });
    return [
      createDelegateTool({ runAgent: supervised, catalog: request.catalog, depth: childDepth }),
      createPlanToolFor(request, runAgent, childDepth, support),
    ];
  };
  const getRunner = createLazyRunner(request, delegationTools);
  return [...delegationTools(TOP_LEVEL_CHILD_DEPTH)];
}

/** Seção do prompt do orquestrador com a equipe disponível. */
export function describeTeamForPrompt(catalog: AgentCatalog): string {
  return `## Equipe de agentes\n\n${describeAgentsForPrompt(catalog)}`;
}
