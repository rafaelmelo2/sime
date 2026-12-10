import type { AgentCatalog, ProviderTier } from "../agents/types.ts";
import type { EventBus } from "../events/bus.ts";

export type EscalationTier = Exclude<ProviderTier, "local">;

/** Degraus acima do local que um agente pode usar, em ordem, e como autorizar o envio à nuvem. */
export type Escalation = Readonly<{
  tiers: readonly EscalationTier[];
  /** Só é chamado antes do degrau `remote`. */
  authorizeRemote: (task: string) => Promise<boolean>;
  bus: EventBus;
}>;

export type EscalationResolverDeps = Readonly<{
  catalog: AgentCatalog;
  providers: Readonly<{ strong?: unknown; remote?: unknown }>;
  authorizeRemote: (task: string) => Promise<boolean>;
  bus: EventBus;
}>;

export function createNoEscalation(bus: EventBus): Escalation {
  return { tiers: [], authorizeRemote: async () => false, bus };
}

/**
 * Escada de escalada de um agente: só com `escalation: on_failure` e `model: auto`.
 * Com `model: remote` o agente já roda no Opus desde a primeira tentativa.
 */
export function createEscalationResolver(
  deps: EscalationResolverDeps,
): (agentId: string) => Escalation {
  return (agentId) => {
    const agent = deps.catalog.get(agentId);
    const isEscalable = agent?.escalation === "on_failure" && agent.model === "auto";
    const tiers: EscalationTier[] = [];
    if (isEscalable && deps.providers.strong) tiers.push("strong");
    if (isEscalable && deps.providers.remote) tiers.push("remote");
    return { tiers, authorizeRemote: deps.authorizeRemote, bus: deps.bus };
  };
}
