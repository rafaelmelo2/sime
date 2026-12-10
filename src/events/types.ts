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
  | { type: "model.loaded"; modelId: string; contextTokens: number }
  | { type: "model.unloaded"; modelId: string }
  | { type: "assistant.delta"; text: string }
  | { type: "assistant.message"; text: string; providerId: string }
  | { type: "tool.called"; callId: string; tool: string; input: unknown }
  | { type: "tool.completed"; callId: string; tool: string; ok: boolean; output: string }
  | { type: "approval.requested"; approvalId: string; tool: string; summary: string }
  | { type: "approval.resolved"; approvalId: string; approved: boolean }
  | { type: "turn.cancelled" }
  | { type: "turn.failed"; message: string }
  | { type: "status"; message: string }
  | {
      type: "context.retrieved";
      query: string;
      /** Só as referências: o texto dos trechos não vai para o log. */
      references: readonly ContextReference[];
      tokens: number;
      warnings: readonly string[];
    }
  | { type: "memory.updated"; action: MemoryAction; id: number }
  | { type: "index.progress"; phase: IndexProgress["phase"]; processed: number; total: number };

export type MemoryAction = "added" | "updated" | "removed";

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
]);
