import type { SimeEvent } from "../events/types.ts";

export type SessionSummary = Readonly<{
  id: string;
  workspace: string;
  createdAt: string;
  updatedAt: string;
  /** Primeira mensagem do usuário, cortada, para a lista do /resume. */
  title: string;
}>;

export type StoredEvent = Readonly<{ sequence: number; at: string; event: SimeEvent }>;

/** Registro persistente de eventos (SPEC §13). Append-only. */
export type SessionStore = Readonly<{
  createSession: (workspace: string) => SessionSummary;
  append: (sessionId: string, event: SimeEvent) => void;
  readEvents: (sessionId: string) => readonly StoredEvent[];
  listSessions: (workspace: string, limit: number) => readonly SessionSummary[];
  close: () => void;
}>;
