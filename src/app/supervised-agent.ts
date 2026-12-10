import type { AgentRunner, AgentRunResult } from "../agents/types.ts";
import type { Escalation } from "../orchestrator/escalation.ts";
import { runSupervised } from "../orchestrator/supervised-run.ts";
import { DEFAULT_MAX_ATTEMPTS, type ValidateTask } from "../tasks/task-executor.ts";

export type SupervisedAgentDeps = Readonly<{
  runAgent: AgentRunner;
  /** O validador nasce por chamada: depende do sinal e do contexto de ferramentas do momento. */
  createValidate: (signal: AbortSignal) => ValidateTask;
  escalationFor: (agentId: string) => Escalation;
}>;

/**
 * `AgentRunner` que valida e escala via `runSupervised`; é o que o `delegate_task` usa.
 * Falha ou cancelamento voltam como `ok: false` com o motivo na saída.
 */
export function createSupervisedAgentRunner(deps: SupervisedAgentDeps): AgentRunner {
  return async (request) => {
    const validate = deps.createValidate(request.signal);
    const outcome = await runSupervised({
      runAgent: deps.runAgent,
      validate: (result) =>
        validate(
          { id: request.agentId, agent: request.agentId, goal: request.task, dependsOn: [] },
          result,
        ),
      request,
      maxAttempts: DEFAULT_MAX_ATTEMPTS,
      escalation: deps.escalationFor(request.agentId),
    });
    if (outcome.kind === "passed") return outcome.result;
    const failure: AgentRunResult = {
      runId: crypto.randomUUID(),
      agentId: request.agentId,
      ok: false,
      output: outcome.kind === "failed" ? outcome.reason : "cancelado",
      providerId: "",
      steps: 0,
    };
    return failure;
  };
}
