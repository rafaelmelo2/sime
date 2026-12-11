import type { PlannedTask, ValidationVerdict } from "../agents/types.ts";
import type { ContextReference, IndexProgress } from "../context/engine-types.ts";

/**
 * Eventos do harness (SPEC §13). A interface só conversa com o harness por eles,
 * o que permite trocar Ink por desktop ou web sem mexer no núcleo (SPEC §4).
 * Nenhum evento carrega segredo: payloads passam por `redactSecrets` antes de persistir.
 */
export type SimeEvent =
  | { type: "session.created"; sessionId: string; workspace: string }
  | { type: "session.resumed"; sessionId: string; workspace: string }
  | { type: "transcript.replayed"; entries: readonly TranscriptEntry[] }
  | { type: "user.message"; text: string }
  /**
   * Ciclo de vida do servidor de chat local (ADR 0008). `mode`: "normal", "longo" ou "forte";
   * `reason` é legível ("você começou a digitar", "sem uso há 30s", "já carregado por outra tela").
   * Também chegam quando outra tela do sime carrega ou desliga o servidor compartilhado.
   */
  | { type: "model.loading"; modelId: string; contextTokens: number; mode: string; reason: string }
  | {
      type: "model.loaded";
      modelId: string;
      contextTokens: number;
      mode?: string;
      reason?: string;
    }
  | { type: "model.unloaded"; modelId: string; reason?: string }
  | { type: "assistant.delta"; text: string }
  /** Raciocínio do provedor remoto em streaming, só para a tela: não entra no histórico nem no log. */
  | { type: "assistant.reasoning.delta"; text: string }
  /**
   * O que o turno está fazendo agora, para a tela nunca ficar parada sem explicação.
   * `idle` marca o fim do turno. Não persiste. `agentRunId` presente = passo de subagente.
   */
  | { type: "turn.activity"; phase: TurnPhase; message: string; agentRunId?: string }
  | { type: "assistant.message"; text: string; providerId: string }
  /**
   * `agentRunId` presente = chamada feita por um subagente. O replay da conversa
   * principal ignora essas chamadas: elas não fazem parte do histórico do orquestrador.
   */
  | { type: "tool.called"; callId: string; tool: string; input: unknown; agentRunId?: string }
  | {
      type: "tool.completed";
      callId: string;
      tool: string;
      ok: boolean;
      output: string;
      agentRunId?: string;
    }
  | { type: "approval.requested"; approvalId: string; tool: string; summary: string }
  | { type: "approval.resolved"; approvalId: string; approved: boolean }
  | { type: "turn.cancelled" }
  | { type: "turn.failed"; message: string }
  /** `transient`: aviso passageiro; a tela mostra no rodapé por alguns segundos, fora do histórico. */
  | { type: "status"; message: string; transient?: boolean }
  | {
      type: "context.retrieved";
      query: string;
      references: readonly ContextReference[];
      tokens: number;
      warnings: readonly string[];
      /**
       * Texto entregue ao modelo junto da mensagem (ADR 0009). Gravado (com segredos mascarados)
       * para o /resume reconstruir o mesmo prompt; ausente em sessões antigas ou sem contexto.
       */
      text?: string;
    }
  | { type: "memory.updated"; action: MemoryAction; id: number }
  | { type: "index.progress"; phase: IndexProgress["phase"]; processed: number; total: number }
  | {
      type: "agent.started";
      runId: string;
      agentId: string;
      task: string;
      depth: number;
      providerId: string;
    }
  | { type: "agent.completed"; runId: string; agentId: string; ok: boolean; summary: string }
  | { type: "plan.created"; planId: string; summary: string; tasks: readonly PlannedTask[] }
  | { type: "task.created"; planId: string; taskId: string; agentId: string; goal: string }
  | { type: "task.completed"; planId: string; taskId: string; attempts: number; summary: string }
  | { type: "task.failed"; planId: string; taskId: string; attempts: number; reason: string }
  /** Um por passo do modelo, inclusive de subagentes; `costUsd` vem da tabela de preços. */
  | {
      type: "usage.recorded";
      providerId: string;
      inputTokens: number;
      outputTokens: number;
      cacheWriteTokens: number;
      cacheReadTokens: number;
      costUsd: number;
    }
  /** `from` e `to` são degraus da escada de modelos: local, strong ou remote. */
  | { type: "model.escalated"; agentId: string; from: string; to: string; reason: string }
  | {
      type: "validation.completed";
      runId: string;
      kind: ValidationVerdict["kind"];
      passed: boolean;
      details: string;
    };

export type MemoryAction = "added" | "updated" | "removed";

export type TurnPhase =
  | "queued"
  | "retrieving-context"
  | "waiting-model"
  /** O servidor local está lendo o prompt (prefill); a mensagem traz a porcentagem. */
  | "reading-prompt"
  | "reasoning"
  | "responding"
  | "running-tool"
  | "waiting-approval"
  | "idle";

/** Trecho da conversa reexibido na tela ao retomar uma sessão. */
export type TranscriptEntry = Readonly<{ role: "user" | "assistant"; text: string }>;

export type SimeEventType = SimeEvent["type"];

/** Eventos que vão para o log persistente da sessão; os de streaming não. */
export const PERSISTED_EVENT_TYPES: ReadonlySet<SimeEventType> = new Set([
  "session.created",
  "session.resumed",
  "user.message",
  "model.loaded",
  "model.unloaded",
  "assistant.message",
  "tool.called",
  "tool.completed",
  "approval.requested",
  "approval.resolved",
  "turn.cancelled",
  "turn.failed",
  "context.retrieved",
  "memory.updated",
  "agent.started",
  "agent.completed",
  "plan.created",
  "task.created",
  "task.completed",
  "task.failed",
  "validation.completed",
  "usage.recorded",
  "model.escalated",
]);
