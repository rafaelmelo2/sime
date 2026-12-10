import type { ToolRisk } from "../tools/types.ts";

export type PermissionDecision = "allow" | "ask" | "deny";

/** Regras de um workspace: ferramenta -> decisão escolhida pelo usuário. */
export type WorkspacePolicy = Readonly<Record<string, PermissionDecision>>;

const DEFAULT_DECISION_BY_RISK: Readonly<Record<ToolRisk, PermissionDecision>> = {
  read: "allow",
  internal: "allow",
  write: "ask",
  execute: "ask",
};

export function defaultDecision(risk: ToolRisk): PermissionDecision {
  return DEFAULT_DECISION_BY_RISK[risk];
}

/**
 * Regra do workspace para a ferramenta; sem regra, o padrão do risco. Allow em write e
 * execute vale porque o usuário escolheu. O path guard continua valendo por fora disto.
 */
export function resolveDecision(
  policy: WorkspacePolicy,
  toolName: string,
  risk: ToolRisk,
): PermissionDecision {
  return policy[toolName] ?? defaultDecision(risk);
}
