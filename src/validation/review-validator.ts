import { z } from "zod";
import evaluatorPrompt from "../../prompts/evaluator.md" with { type: "text" };
import type { PlannedTask, ValidationVerdict } from "../agents/types.ts";
import { completeStructured } from "../providers/structured.ts";
import type { ModelProvider } from "../providers/types.ts";

const REVIEW_MAX_OUTPUT_TOKENS = 600;
const MAX_OUTPUT_CHARS = 6000;

const ReviewSchema = z.object({ approved: z.boolean(), issues: z.array(z.string()) });

export type ReviewRequest = Readonly<{
  provider: ModelProvider;
  task: Pick<PlannedTask, "goal">;
  output: string;
  diff: string;
  signal: AbortSignal;
}>;

function buildPrompt({ task, output, diff }: ReviewRequest): string {
  const shownDiff = diff
    ? `\n\nDiff do projeto:\n${diff}`
    : "\n\nSem mudanças no projeto (diff vazio).";
  return `Tarefa:\n${task.goal}\n\nResposta do agente:\n${output.slice(0, MAX_OUTPUT_CHARS)}${shownDiff}`;
}

export async function reviewResult(request: ReviewRequest): Promise<ValidationVerdict> {
  const review = await completeStructured({
    provider: request.provider,
    messages: [
      { role: "system", content: evaluatorPrompt },
      { role: "user", content: buildPrompt(request) },
    ],
    schema: ReviewSchema,
    name: "review_verdict",
    maxOutputTokens: REVIEW_MAX_OUTPUT_TOKENS,
    signal: request.signal,
  });
  const details = review.approved
    ? "aprovado"
    : review.issues.join("; ") || "reprovado sem detalhes";
  return { kind: "review", passed: review.approved, details };
}
