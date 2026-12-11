import type { EventBus } from "../events/bus.ts";
import type { ApprovalRequest } from "../tools/types.ts";

/** `always` aprova e grava allow para a ferramenta neste workspace. */
export type ApprovalDecision = "once" | "always" | "deny";

export type ApprovalBroker = Readonly<{
  request: (request: ApprovalRequest) => Promise<boolean>;
  resolve: (approvalId: string, decision: ApprovalDecision) => void;
  denyAll: () => void;
}>;

type PendingApproval = Readonly<{ tool: string; settle: (approved: boolean) => void }>;

/** Aprovações pendentes: cada pedido espera a interface chamar `resolve`. */
export function createApprovalBroker(
  bus: EventBus,
  onAlways: (tool: string) => void = () => {},
): ApprovalBroker {
  const pending = new Map<string, PendingApproval>();

  function resolve(approvalId: string, decision: ApprovalDecision): void {
    const entry = pending.get(approvalId);
    if (!entry) {
      bus.emit({
        type: "status",
        message: `Aprovação desconhecida ou já resolvida: ${approvalId}.`,
      });
      return;
    }
    pending.delete(approvalId);
    const approved = decision !== "deny";
    if (decision === "always") onAlways(entry.tool);
    bus.emit({ type: "approval.resolved", approvalId, approved });
    entry.settle(approved);
  }

  function request(approval: ApprovalRequest): Promise<boolean> {
    const approvalId = crypto.randomUUID();
    // Registra antes de emitir: quem escuta pode resolver na hora, dentro do próprio emit.
    const outcome = new Promise<boolean>((settle) =>
      pending.set(approvalId, { tool: approval.tool, settle }),
    );
    bus.emit({
      type: "turn.activity",
      phase: "waiting-approval",
      message: `Aguardando sua aprovação para ${approval.tool}`,
    });
    bus.emit({
      type: "approval.requested",
      approvalId,
      tool: approval.tool,
      summary: approval.summary,
    });
    return outcome;
  }

  function denyAll(): void {
    for (const approvalId of [...pending.keys()]) resolve(approvalId, "deny");
  }

  return { request, resolve, denyAll };
}
