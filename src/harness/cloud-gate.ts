import type { CloudConsent } from "../config/schema.ts";
import type { EventBus } from "../events/bus.ts";
import type { PermissionDecision } from "../permissions/policy.ts";
import type { ApprovalRequest, ToolRisk } from "../tools/types.ts";
import { CLOUD_PERMISSION, CLOUD_RISK } from "./permission-actions.ts";

const TASK_SUMMARY_CHARS = 200;

export type CloudGate = Readonly<{
  /** Pode enviar esta tarefa à nuvem? Pergunta no máximo uma vez por sessão. */
  authorize: (task: string) => Promise<boolean>;
}>;

export type CloudGateDeps = Readonly<{
  consent: CloudConsent;
  requestApproval: (request: ApprovalRequest) => Promise<boolean>;
  permissionFor: (tool: string, risk: ToolRisk) => PermissionDecision;
  bus: EventBus;
}>;

function clip(task: string): string {
  const oneLine = task.replace(/\s+/g, " ").trim();
  return oneLine.length <= TASK_SUMMARY_CHARS
    ? oneLine
    : `${oneLine.slice(0, TASK_SUMMARY_CHARS)}...`;
}

/**
 * Controle de envio de dados à nuvem (SPEC §14) para a escalada automática. `/model opus`
 * feito pelo usuário já é consentimento explícito e não passa por aqui. Precedência: `deny`
 * (config ou política do workspace) vence `allow`; sem nenhum dos dois, pergunta uma vez
 * por sessão, e "sempre" grava allow para a ferramenta "cloud" na política.
 */
export function createCloudGate(deps: CloudGateDeps): CloudGate {
  let sessionDecision: boolean | null = null;
  let hasWarnedDenied = false;
  const resetSession = () => {
    sessionDecision = null;
    hasWarnedDenied = false;
  };
  deps.bus.on("session.created", resetSession);
  deps.bus.on("session.resumed", resetSession);

  function deny(reason: string): false {
    if (!hasWarnedDenied) deps.bus.emit({ type: "status", message: reason });
    hasWarnedDenied = true;
    return false;
  }

  async function ask(task: string): Promise<boolean> {
    sessionDecision ??= await deps.requestApproval({
      tool: CLOUD_PERMISSION,
      summary: `Enviar a tarefa e trechos do projeto ao Claude Opus (Anthropic) para resolver: ${clip(task)}`,
    });
    return sessionDecision;
  }

  return {
    authorize: async (task) => {
      const policy = deps.permissionFor(CLOUD_PERMISSION, CLOUD_RISK);
      if (deps.consent === "deny")
        return deny("Escalada para o Opus desativada (remote.consent = deny na config).");
      if (policy === "deny")
        return deny('Escalada para o Opus bloqueada pela permissão "cloud" deste workspace.');
      if (deps.consent === "allow" || policy === "allow") return true;
      return ask(task);
    },
  };
}
