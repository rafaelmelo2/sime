import { z } from "zod";

/**
 * Agente = unidade especializada de execução (SPEC §5), não um modelo físico:
 * todos compartilham os modelos carregados e mudam prompt, ferramentas e limites.
 */

/** `auto`: começa local e sobe para o Opus quando a validação falha (Fase 4). */
export const AgentModelPreferenceSchema = z.enum(["local", "remote", "auto"]);
export type AgentModelPreference = z.infer<typeof AgentModelPreferenceSchema>;

/** `checks` roda o comando de verificação do projeto; `review` pede parecer ao avaliador. */
export const AgentValidationSchema = z.enum(["none", "checks", "review"]);
export type AgentValidation = z.infer<typeof AgentValidationSchema>;

export const AgentEscalationSchema = z.enum(["never", "on_failure"]);
export type AgentEscalation = z.infer<typeof AgentEscalationSchema>;

const MAX_AGENT_STEPS = 40;

/** Frontmatter YAML de `agents/*.md`; o corpo do arquivo é o prompt do sistema. */
export const AgentFrontmatterSchema = z.object({
  id: z.string().regex(/^[a-z][a-z0-9-]*$/, "id em minúsculas, números e hífen"),
  name: z.string().min(1),
  /** Lido pelo orquestrador para decidir a quem delegar: diga quando usar. */
  description: z.string().min(1),
  tools: z.array(z.string().min(1)).min(1),
  model: AgentModelPreferenceSchema.default("local"),
  maxSteps: z.number().int().min(1).max(MAX_AGENT_STEPS).default(15),
  validation: AgentValidationSchema.default("none"),
  escalation: AgentEscalationSchema.default("never"),
});
export type AgentFrontmatter = z.infer<typeof AgentFrontmatterSchema>;

export type AgentSource = "builtin" | "user";

export type AgentDefinition = AgentFrontmatter &
  Readonly<{ systemPrompt: string; source: AgentSource }>;

export type AgentCatalog = Readonly<{
  list: () => readonly AgentDefinition[];
  get: (id: string) => AgentDefinition | undefined;
  /** Problemas ao carregar agentes do usuário: o arquivo é ignorado e o motivo aparece aqui. */
  warnings: readonly string[];
}>;

/** Degrau da escada de modelos (SPEC §10): local, local mais forte (nível 2) ou Opus. */
export type ProviderTier = "local" | "strong" | "remote";

export type AgentRunRequest = Readonly<{
  agentId: string;
  task: string;
  /** Material extra do chamador (resultados de tarefas anteriores, por exemplo). */
  extraContext?: string;
  /** Força o degrau; sem ele vale o `model` do agente. `strong` sem modelo forte usa o local. */
  providerTier?: ProviderTier;
  /**
   * Se o agente esgotar os passos sem resposta final, ganha mais um passo para escrevê-la (o
   * dossiê do `contextualizer` não pode se perder no limite de passos).
   */
  requireFinalAnswer?: boolean;
  /** 0 = conversa principal; o limite de recursão vale a partir daqui (SPEC §9). */
  depth: number;
  signal: AbortSignal;
}>;

export type AgentRunResult = Readonly<{
  runId: string;
  agentId: string;
  ok: boolean;
  /** Resposta final do agente; em falha, o motivo. */
  output: string;
  providerId: string;
  steps: number;
}>;

export type AgentRunner = (request: AgentRunRequest) => Promise<AgentRunResult>;

/** Plano produzido pelo planner (SPEC §9: grafo de tarefas). */
export const PlannedTaskSchema = z.object({
  id: z.string().min(1),
  agent: z.string().min(1),
  goal: z.string().min(1),
  dependsOn: z.array(z.string()).default([]),
});
export type PlannedTask = z.infer<typeof PlannedTaskSchema>;

const MAX_PLAN_TASKS = 8;

export const TaskPlanSchema = z.object({
  summary: z.string().min(1),
  tasks: z.array(PlannedTaskSchema).min(1).max(MAX_PLAN_TASKS),
});
export type TaskPlan = z.infer<typeof TaskPlanSchema>;

export type TaskStatus = "pending" | "running" | "completed" | "failed" | "skipped";

export type TaskOutcome = Readonly<{
  taskId: string;
  status: TaskStatus;
  output: string;
  attempts: number;
}>;

export type ValidationVerdict = Readonly<{
  kind: "checks" | "review";
  passed: boolean;
  /** Resumo curto: comando e resultado, ou problemas apontados pelo avaliador. */
  details: string;
}>;
