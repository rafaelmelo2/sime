import type {
  AgentDefinition,
  AgentRunResult,
  PlannedTask,
  ValidationVerdict,
} from "../agents/types.ts";
import type { EventBus } from "../events/bus.ts";
import type { ModelProvider } from "../providers/types.ts";
import type { ValidateTask } from "../tasks/task-executor.ts";
import type { ToolOutcome } from "../tools/types.ts";
import { runChecks } from "./checks-validator.ts";
import { reviewResult } from "./review-validator.ts";
import { collectDiff } from "./workspace-diff.ts";

export type ValidatorDeps = Readonly<{
  workspaceRoot: string;
  /** Provedor do avaliador (modelo local ou remoto, decisão de quem monta). */
  provider: ModelProvider;
  getAgent: (id: string) => Pick<AgentDefinition, "validation"> | undefined;
  executeTool: (name: string, input: unknown) => Promise<ToolOutcome>;
  bus: EventBus;
  signal: AbortSignal;
}>;

function runValidation(
  deps: ValidatorDeps,
  mode: "checks" | "review",
  task: PlannedTask,
  result: AgentRunResult,
): Promise<ValidationVerdict> {
  if (mode === "checks")
    return runChecks({ workspaceRoot: deps.workspaceRoot, executeTool: deps.executeTool });
  return collectDiff(deps.workspaceRoot).then((diff) =>
    reviewResult({
      provider: deps.provider,
      task,
      output: result.output,
      diff,
      signal: deps.signal,
    }),
  );
}

/** Devolve a função `validate` do executor; a escolha vem do campo `validation` do agente. */
export function createValidator(deps: ValidatorDeps): ValidateTask {
  return async (task, result) => {
    const mode = deps.getAgent(task.agent)?.validation ?? "none";
    if (mode === "none") return null;
    const verdict = await runValidation(deps, mode, task, result);
    deps.bus.emit({
      type: "validation.completed",
      runId: result.runId,
      kind: verdict.kind,
      passed: verdict.passed,
      details: verdict.details,
    });
    return verdict;
  };
}
