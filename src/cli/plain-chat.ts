import { createInterface } from "node:readline";
import type { SimeEvent } from "../events/types.ts";
import type { ApprovalDecision } from "../harness/approvals.ts";
import type { Harness } from "../harness/types.ts";
import { executeCommand, isCommand } from "./commands.ts";
import { formatErrorMessage } from "./error-format.ts";
import { approvalTitle } from "./layout/bottom-rows.ts";
import { formatToolCall } from "./tool-format.ts";

const APPROVAL_ANSWERS: Readonly<Record<string, ApprovalDecision>> = {
  s: "once",
  y: "once",
  a: "always",
  n: "deny",
};

/** Texto simples para cada evento que importa a quem lê um log ou um pipe; nulo = nada. */
export function plainLine(event: SimeEvent): string | null {
  switch (event.type) {
    case "assistant.message":
      return event.text.trim() === "" ? null : event.text;
    case "tool.completed":
      return `${event.ok ? "✓" : "✗"} ${event.tool}`;
    case "tool.called":
      return `… ${formatToolCall(event.tool, event.input)}`;
    case "approval.requested":
      return `${approvalTitle(event.tool)}\n${event.summary}\n(s sim, a sempre neste projeto, n não)`;
    case "turn.failed":
      return `Erro: ${formatErrorMessage(event.message).message}`;
    case "turn.cancelled":
      return "Interrompido.";
    case "status":
      return event.message;
    default:
      return null;
  }
}

/**
 * Modo sem terminal (stdin ou stdout redirecionados): uma linha por mensagem, eventos como
 * texto corrido, sem tela alternativa nem cores. Aprovação pendente lê a próxima linha.
 */
export async function runPlainChat(harness: Harness): Promise<void> {
  const write = (text: string) => process.stdout.write(`${text}\n`);
  let pendingApproval: string | null = null;
  const stop = harness.bus.onAny((event) => {
    if (event.type === "approval.requested") pendingApproval = event.approvalId;
    if (event.type === "approval.resolved") pendingApproval = null;
    const line = plainLine(event);
    if (line !== null) write(line);
  });
  const lines = createInterface({ input: process.stdin, terminal: false });
  let turn: Promise<void> = Promise.resolve();
  for await (const raw of lines) {
    const line = raw.trim();
    if (line === "") continue;
    const decision = APPROVAL_ANSWERS[line.toLowerCase()];
    if (pendingApproval && decision) {
      harness.resolveApproval(pendingApproval, decision);
      continue;
    }
    await turn;
    if (isCommand(line)) {
      const result = executeCommand(line, harness);
      if (result.kind === "exit") break;
      if (result.kind === "reply") write(result.text);
      continue;
    }
    turn = harness.sendUserMessage(line).catch((error: unknown) => {
      write(`Erro: ${error instanceof Error ? error.message : String(error)}`);
    });
  }
  await turn;
  stop();
  await harness.shutdown();
}
