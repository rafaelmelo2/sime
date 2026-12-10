import type { ValidationVerdict } from "../agents/types.ts";
import { DENIED_BY_POLICY_OUTPUT, USER_DENIED_OUTPUT_PREFIX } from "../tools/registry.ts";
import type { ToolOutcome } from "../tools/types.ts";
import { detectCheckCommand } from "./check-command.ts";

const MAX_DETAILS_CHARS = 1500;
const CHECK_TIMEOUT_SECONDS = 300;

export type RunChecksRequest = Readonly<{
  workspaceRoot: string;
  /** Deve passar pelo registry, para valerem a aprovação e as permissões do usuário. */
  executeTool: (name: string, input: unknown) => Promise<ToolOutcome>;
}>;

function isDenied(outcome: ToolOutcome): boolean {
  return (
    !outcome.ok &&
    (outcome.output.startsWith(USER_DENIED_OUTPUT_PREFIX) ||
      outcome.output === DENIED_BY_POLICY_OUTPUT)
  );
}

function tail(text: string): string {
  return text.length <= MAX_DETAILS_CHARS ? text : `...${text.slice(-MAX_DETAILS_CHARS)}`;
}

export async function runChecks(request: RunChecksRequest): Promise<ValidationVerdict> {
  const command = detectCheckCommand(request.workspaceRoot);
  if (!command)
    return { kind: "checks", passed: true, details: "nenhum comando de verificação detectado" };
  const outcome = await request.executeTool("run_command", {
    command,
    timeout_seconds: CHECK_TIMEOUT_SECONDS,
  });
  if (isDenied(outcome))
    return { kind: "checks", passed: false, details: `usuário negou rodar \`${command}\`` };
  // O fim da saída é onde estão os erros dos testes.
  return { kind: "checks", passed: outcome.ok, details: `\`${command}\`: ${tail(outcome.output)}` };
}
