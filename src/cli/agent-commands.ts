import type { AgentDefinition } from "../agents/types.ts";
import type { Harness, PermissionEntry } from "../harness/types.ts";
import type { PermissionDecision } from "../permissions/policy.ts";
import type { CommandResult } from "./commands.ts";

const DECISIONS: ReadonlySet<string> = new Set<PermissionDecision>(["allow", "ask", "deny"]);
const SOURCE_LABELS: Readonly<Record<AgentDefinition["source"], string>> = {
  builtin: "embutido",
  user: "usuário",
};
const PERMISSIONS_USAGE =
  "Uso: /permissions, /permissions allow|ask|deny <ferramenta> ou /permissions reset [ferramenta].";

function reply(text: string): CommandResult {
  return { kind: "reply", text };
}

function formatAgent(agent: AgentDefinition): string {
  return [
    `  ${agent.id}  ${agent.name}`,
    `    modelo: ${agent.model} · validação: ${agent.validation} · origem: ${SOURCE_LABELS[agent.source]}`,
    `    ferramentas: ${agent.tools.join(", ")}`,
  ].join("\n");
}

export function runAgents(harness: Harness): CommandResult {
  const agents = harness.listAgents();
  const warnings = harness.getAgentWarnings().map((warning) => `  aviso: ${warning}`);
  if (agents.length === 0) return reply(["Nenhum agente carregado.", ...warnings].join("\n"));
  return reply(["Agentes:", ...agents.map(formatAgent), ...warnings].join("\n"));
}

function formatPermission(entry: PermissionEntry): string {
  const suffix = entry.isDefault ? " (padrão)" : "";
  return `  ${entry.tool}  ${entry.risk}  ${entry.decision}${suffix}`;
}

export function runPermissions(harness: Harness, args: readonly string[]): CommandResult {
  const [action, tool] = args;
  if (action === undefined) return reply(formatPermissionList(harness));
  if (action === "reset") {
    harness.resetPermissions(tool);
    return reply(
      tool ? `Permissão de ${tool} voltou ao padrão.` : "Permissões voltaram ao padrão.",
    );
  }
  if (!DECISIONS.has(action) || tool === undefined) return reply(PERMISSIONS_USAGE);
  harness.setPermission(tool, action as PermissionDecision);
  const applied = harness.getPermissions().find((entry) => entry.tool === tool);
  // Se não aplicou, o harness já explicou o motivo por evento `status`.
  if (applied?.decision !== action) return { kind: "silent" };
  return reply(`Permissão de ${tool}: ${action}.`);
}

function formatPermissionList(harness: Harness): string {
  const rows = harness.getPermissions().map(formatPermission);
  return ["Permissões deste workspace (ferramenta, risco, decisão):", ...rows].join("\n");
}
