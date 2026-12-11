import { createAgentRunner, MAX_DELEGATION_DEPTH } from "../agents/agent-runner.ts";
import { CONTEXT_AGENT_ID, delegableCatalog, describeAgentsForPrompt } from "../agents/catalog.ts";
import type { AgentCatalog, AgentRunner } from "../agents/types.ts";
import type { CloudConsent, HarnessMode } from "../config/schema.ts";
import type { ContextEngine } from "../context/engine-types.ts";
import { createCloudGate } from "../harness/cloud-gate.ts";
import type { Harness } from "../harness/types.ts";
import { createEscalationResolver } from "../orchestrator/escalation.ts";
import type { ModelProvider } from "../providers/types.ts";
import { createPlan } from "../tasks/planner.ts";
import { executePlan } from "../tasks/task-executor.ts";
import { createDelegateTool } from "../tools/delegate-tool.ts";
import { createGatherContextTool } from "../tools/gather-context-tool.ts";
import { createPlanTool } from "../tools/plan-tool.ts";
import { createToolRegistry, type RegisteredTool } from "../tools/registry.ts";
import { createValidator } from "../validation/create-validator.ts";
import { createSupervisedAgentRunner } from "./supervised-agent.ts";
import { createTurnDossier, type TurnDossier } from "./turn-dossier.ts";

/** Orçamentos dos subagentes e do planner, em tokens; o modelo local tem 16k de janela. */
const AGENT_CONTEXT_BUDGET_TOKENS = 2500;
/** No orquestrador o especialista também recebe o dossiê: a recuperação cai para ~1,5 mil (ADR 0011). */
const ORCHESTRATED_AGENT_CONTEXT_TOKENS = 1500;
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
  /** `orchestrator` acrescenta o `gather_context` e o dossiê do turno (ADR 0011). */
  mode: HarnessMode;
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
      contextBudgetTokens:
        request.mode === "orchestrator"
          ? ORCHESTRATED_AGENT_CONTEXT_TOKENS
          : AGENT_CONTEXT_BUDGET_TOKENS,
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
  support: Support,
): RegisteredTool {
  const knownAgents = delegableCatalog(request.catalog)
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
        ...(support.dossier?.get() ? { sharedContext: support.dossier.get() } : {}),
      }),
  });
}

type Support = Readonly<{
  validate: ReturnType<typeof createValidateFactory>;
  escalationFor: EscalationFor;
  /** Só no orquestrador: o último dossiê do turno. */
  dossier?: TurnDossier;
}>;

/**
 * `delegate_task` e `run_plan` da conversa principal (SPEC §9: delegação e grafo de tarefas) e,
 * no orquestrador, o `gather_context` (ADR 0011).
 */
export function createTeamTools(request: TeamToolsRequest): RegisteredTool[] {
  const dossier =
    request.mode === "orchestrator" ? createTurnDossier(() => request.getHarness().bus) : undefined;
  const support: Support = {
    validate: createValidateFactory(request),
    escalationFor: createEscalationFor(request),
    ...(dossier ? { dossier } : {}),
  };
  const delegationTools: DelegationFactory = (childDepth) => {
    const runAgent: AgentRunner = (agentRequest) => getRunner()(agentRequest);
    const supervised = createSupervisedAgentRunner({
      runAgent,
      createValidate: support.validate,
      escalationFor: support.escalationFor,
    });
    return [
      createDelegateTool({
        runAgent: supervised,
        catalog: delegableCatalog(request.catalog),
        depth: childDepth,
        ...(dossier ? { getSharedContext: dossier.get } : {}),
      }),
      createPlanToolFor(request, runAgent, childDepth, support),
    ];
  };
  const getRunner = createLazyRunner(request, delegationTools);
  const team = [...delegationTools(TOP_LEVEL_CHILD_DEPTH)];
  if (!dossier) return team;
  const gather = createGatherContextTool({
    runAgent: (agentRequest) => getRunner()(agentRequest),
    agentId: CONTEXT_AGENT_ID,
    depth: TOP_LEVEL_CHILD_DEPTH,
    onDossier: dossier.set,
  });
  return [gather, ...team];
}

/** Seção do prompt do orquestrador com a equipe disponível. */
export function describeTeamForPrompt(catalog: AgentCatalog): string {
  return `## Equipe de agentes\n\n${describeAgentsForPrompt(delegableCatalog(catalog))}`;
}

/** Agentes do usuário (`~/.sime/agents`) para o prompt do orquestrador; vazio sem nenhum. */
export function describeUserAgentsForPrompt(catalog: AgentCatalog): string {
  const own = delegableCatalog(catalog)
    .list()
    .filter((agent) => agent.source === "user");
  if (own.length === 0) return "";
  const lines = own.map((agent) => `- ${agent.id}: ${agent.description}`).join("\n");
  return `## Agentes do usuário\n\n${lines}`;
}
