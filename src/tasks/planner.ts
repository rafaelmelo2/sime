import plannerPrompt from "../../prompts/planner.md" with { type: "text" };
import type { TaskPlan } from "../agents/types.ts";
import { TaskPlanSchema } from "../agents/types.ts";
import { completeStructured } from "../providers/structured.ts";
import type { ChatMessage, ModelProvider } from "../providers/types.ts";
import { validatePlan } from "./task-graph.ts";

const PLANNER_MAX_OUTPUT_TOKENS = 1500;
const MAX_ATTEMPTS = 2;

export type KnownAgent = Readonly<{ id: string; description: string }>;

export type CreatePlanRequest = Readonly<{
  provider: ModelProvider;
  goal: string;
  overview: string;
  knownAgents: readonly KnownAgent[];
  signal: AbortSignal;
}>;

function buildMessages(request: CreatePlanRequest): ChatMessage[] {
  const agents = request.knownAgents.map((agent) => `- ${agent.id}: ${agent.description}`);
  const overview = request.overview ? `Visão geral do projeto:\n${request.overview}\n\n` : "";
  const content = `${overview}Agentes disponíveis:\n${agents.join("\n")}\n\nObjetivo:\n${request.goal}`;
  return [
    { role: "system", content: plannerPrompt },
    { role: "user", content },
  ];
}

function requestPlan(request: CreatePlanRequest, messages: readonly ChatMessage[]) {
  return completeStructured({
    provider: request.provider,
    messages,
    schema: TaskPlanSchema,
    name: "task_plan",
    maxOutputTokens: PLANNER_MAX_OUTPUT_TOKENS,
    signal: request.signal,
  });
}

/** Cria o plano e valida o grafo; se o grafo for inválido, devolve o erro ao modelo uma vez. */
export async function createPlan(request: CreatePlanRequest): Promise<TaskPlan> {
  const knownIds = request.knownAgents.map((agent) => agent.id);
  let messages = buildMessages(request);
  for (let attempt = 1; ; attempt++) {
    const plan = await requestPlan(request, messages);
    try {
      validatePlan(plan, knownIds);
      return plan;
    } catch (error) {
      if (attempt >= MAX_ATTEMPTS) throw error;
      const reason = (error as Error).message;
      messages = [
        ...messages,
        { role: "assistant", content: JSON.stringify(plan), toolCalls: [] },
        { role: "user", content: `${reason}\nCorrija e responda de novo só com o JSON.` },
      ];
    }
  }
}
