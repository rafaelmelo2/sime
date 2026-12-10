import type {
  AgentRunner,
  AgentRunRequest,
  AgentRunResult,
  ProviderTier,
  ValidationVerdict,
} from "../agents/types.ts";
import type { Escalation } from "./escalation.ts";

export type SupervisedRequest = Readonly<{
  runAgent: AgentRunner;
  /** Sem validador (ou com resultado nulo), a saída do agente vale como está. */
  validate?: (result: AgentRunResult) => Promise<ValidationVerdict | null>;
  request: AgentRunRequest;
  /** Tentativas no modelo local, a primeira inclusa. */
  maxAttempts: number;
  escalation: Escalation;
}>;

export type SupervisedOutcome =
  | Readonly<{ kind: "passed"; output: string; attempts: number; result: AgentRunResult }>
  | Readonly<{ kind: "failed"; reason: string; attempts: number }>
  | Readonly<{ kind: "cancelled"; attempts: number }>;

type Attempt =
  | { kind: "passed"; result: AgentRunResult }
  | { kind: "rejected"; reason: string }
  | { kind: "cancelled" };

function withRetryReason(request: AgentRunRequest, reason: string | undefined): AgentRunRequest {
  if (!reason) return request;
  const note = `A tentativa anterior foi reprovada: ${reason}\nCorrija.`;
  const extraContext = request.extraContext ? `${request.extraContext}\n\n${note}` : note;
  return { ...request, extraContext };
}

async function attempt(
  supervised: SupervisedRequest,
  tier: ProviderTier | undefined,
  reason: string | undefined,
): Promise<Attempt> {
  const base = withRetryReason(supervised.request, reason);
  const result = await supervised.runAgent(tier ? { ...base, providerTier: tier } : base);
  if (!result.ok) return { kind: "rejected", reason: `o agente falhou: ${result.output}` };
  const verdict = await supervised.validate?.(result);
  if (verdict && !verdict.passed)
    return {
      kind: "rejected",
      reason: `validação (${verdict.kind}) reprovou: ${verdict.details}`,
    };
  return { kind: "passed", result };
}

/** Exceção no agente ou no validador vira motivo de falha, exceto quando o usuário cancelou. */
async function safeAttempt(
  supervised: SupervisedRequest,
  tier: ProviderTier | undefined,
  reason: string | undefined,
): Promise<Attempt> {
  if (supervised.request.signal.aborted) return { kind: "cancelled" };
  try {
    return await attempt(supervised, tier, reason);
  } catch (error) {
    if (supervised.request.signal.aborted) return { kind: "cancelled" };
    return { kind: "rejected", reason: error instanceof Error ? error.message : String(error) };
  }
}

async function mayEscalate(supervised: SupervisedRequest, tier: ProviderTier): Promise<boolean> {
  if (tier !== "remote") return true;
  const approved = await supervised.escalation.authorizeRemote(supervised.request.task);
  if (!approved)
    supervised.escalation.bus.emit({
      type: "status",
      message: `Escalada de ${supervised.request.agentId} para o Opus não autorizada; seguindo sem ela.`,
    });
  return approved;
}

type Ladder = Readonly<{ tier: ProviderTier | undefined; from: ProviderTier | null }>;

/** Degraus em ordem: as tentativas locais e depois uma tentativa por degrau de escalada. */
function buildLadder(supervised: SupervisedRequest): Ladder[] {
  const local = Array.from(
    { length: supervised.maxAttempts },
    (): Ladder => ({ tier: undefined, from: null }),
  );
  const escalated = supervised.escalation.tiers.map((tier, index): Ladder => {
    const from = index === 0 ? "local" : (supervised.escalation.tiers[index - 1] ?? "local");
    return { tier, from };
  });
  return [...local, ...escalated];
}

/**
 * Execução supervisionada (SPEC §10): tentativas locais com validação e o motivo da falha
 * na tentativa seguinte; depois, se o agente permite, uma tentativa final em cada degrau
 * acima (modelo local mais forte, Opus). Cada subida vira o evento `model.escalated`.
 */
export async function runSupervised(supervised: SupervisedRequest): Promise<SupervisedOutcome> {
  let reason: string | undefined;
  let attempts = 0;
  for (const step of buildLadder(supervised)) {
    if (step.tier && !(await mayEscalate(supervised, step.tier))) break;
    if (step.tier && step.from && reason)
      supervised.escalation.bus.emit({
        type: "model.escalated",
        agentId: supervised.request.agentId,
        from: step.from,
        to: step.tier,
        reason,
      });
    const result = await safeAttempt(supervised, step.tier, reason);
    if (result.kind === "cancelled") return { kind: "cancelled", attempts };
    attempts++;
    if (result.kind === "passed")
      return { kind: "passed", output: result.result.output, attempts, result: result.result };
    reason = result.reason;
  }
  return { kind: "failed", reason: reason ?? "falha desconhecida", attempts };
}
