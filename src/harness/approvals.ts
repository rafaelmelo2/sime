import type { EventBus } from "../events/bus.ts";
import type { ApprovalRequest } from "../tools/types.ts";

export type ApprovalBroker = Readonly<{
  request: (request: ApprovalRequest) => Promise<boolean>;
  resolve: (approvalId: string, approved: boolean) => void;
  denyAll: () => void;
}>;

/** Aprovações pendentes: cada pedido espera a interface chamar `resolve`. */
export function createApprovalBroker(bus: EventBus): ApprovalBroker {
  const pending = new Map<string, (approved: boolean) => void>();

  function resolve(approvalId: string, approved: boolean): void {
    const settle = pending.get(approvalId);
    if (!settle) {
      bus.emit({
        type: "status",
        message: `Aprovação desconhecida ou já resolvida: ${approvalId}.`,
      });
      return;
    }
    pending.delete(approvalId);
    bus.emit({ type: "approval.resolved", approvalId, approved });
    settle(approved);
  }

  function request(approval: ApprovalRequest): Promise<boolean> {
    const approvalId = crypto.randomUUID();
    // Registra antes de emitir: quem escuta pode resolver na hora, dentro do próprio emit.
    const decision = new Promise<boolean>((settle) => pending.set(approvalId, settle));
    bus.emit({
      type: "approval.requested",
      approvalId,
      tool: approval.tool,
      summary: approval.summary,
    });
    return decision;
  }

  function denyAll(): void {
    for (const approvalId of [...pending.keys()]) resolve(approvalId, false);
  }

  return { request, resolve, denyAll };
}
