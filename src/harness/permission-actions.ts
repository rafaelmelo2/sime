import type { EventBus } from "../events/bus.ts";
import {
  defaultDecision,
  type PermissionDecision,
  resolveDecision,
} from "../permissions/policy.ts";
import type { PolicyStore } from "../permissions/policy-store.ts";
import type { ToolRegistry, ToolRisk } from "../tools/types.ts";
import type { PermissionEntry } from "./types.ts";

/**
 * Permissão sem ferramenta no registry: o envio de dados à nuvem (SPEC §14). Risco `execute`
 * porque o padrão é perguntar.
 */
export const CLOUD_PERMISSION = "cloud";
export const CLOUD_RISK: ToolRisk = "execute";

export type PermissionActions = Readonly<{
  permissionFor: (tool: string, risk: ToolRisk) => PermissionDecision;
  list: () => readonly PermissionEntry[];
  set: (tool: string, decision: PermissionDecision) => void;
  reset: (tool?: string) => void;
  allow: (tool: string) => void;
}>;

type Dependencies = Readonly<{
  policy: PolicyStore | undefined;
  registry: ToolRegistry;
  workspace: string;
  bus: EventBus;
}>;

/** Permissões do workspace; sem `policy`, vale sempre o padrão do risco. */
export function createPermissionActions(deps: Dependencies): PermissionActions {
  const { policy, registry, workspace, bus } = deps;
  const rules = () => policy?.forWorkspace(workspace) ?? {};

  function warn(message: string): void {
    bus.emit({ type: "status", message });
  }

  function guarded(tool: string | undefined, apply: (store: PolicyStore) => void): void {
    const known = [...registry.risks().map((entry) => entry.tool), CLOUD_PERMISSION];
    if (tool !== undefined && !known.includes(tool)) {
      warn(`Ferramenta desconhecida: "${tool}". Disponíveis: ${known.join(", ")}.`);
      return;
    }
    if (!policy) {
      warn("Política de permissões indisponível nesta sessão.");
      return;
    }
    try {
      apply(policy);
    } catch (error) {
      warn(`Falha ao gravar permissões: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  return {
    permissionFor: (tool, risk) => resolveDecision(rules(), tool, risk),
    list: () =>
      [...registry.risks(), { tool: CLOUD_PERMISSION, risk: CLOUD_RISK }].map(({ tool, risk }) => {
        const rule = rules()[tool];
        return {
          tool,
          risk,
          decision: rule ?? defaultDecision(risk),
          isDefault: rule === undefined,
        };
      }),
    set: (tool, decision) => guarded(tool, (store) => store.set(workspace, tool, decision)),
    reset: (tool) => guarded(tool, (store) => store.reset(workspace, tool)),
    allow: (tool) => guarded(tool, (store) => store.set(workspace, tool, "allow")),
  };
}
