import type { ContextReference, IndexStats } from "../context/engine-types.ts";
import type { EventBus } from "../events/bus.ts";
import type { MemoryKind, MemoryRecord, MemoryStatus } from "../memory/types.ts";
import type { SessionSummary } from "../sessions/types.ts";

export type ProviderChoice = "local" | "remote";

export type HarnessStatus = Readonly<{
  sessionId: string;
  workspace: string;
  provider: ProviderChoice;
  modelId: string;
  isBusy: boolean;
}>;

/**
 * Fronteira entre o núcleo e qualquer interface (SPEC §4). A interface manda
 * comandos por aqui e recebe tudo o mais pelo `bus`.
 */
export type Harness = Readonly<{
  bus: EventBus;
  sendUserMessage: (text: string) => Promise<void>;
  cancelTurn: () => void;
  resolveApproval: (approvalId: string, approved: boolean) => void;
  newSession: () => void;
  resumeSession: (sessionId: string) => void;
  listSessions: () => readonly SessionSummary[];
  selectProvider: (choice: ProviderChoice) => void;
  getStatus: () => HarnessStatus;
  /** Estatísticas do índice; nulo sem Context Engine. */
  getContextStats: () => IndexStats | null;
  /** Referências do contexto da última mensagem; nulo se ainda não houve busca. */
  getLastContext: () => readonly ContextReference[] | null;
  /** Reindexa o workspace e relata por evento `status`; nunca rejeita. */
  reindexWorkspace: () => Promise<void>;
  listMemories: () => readonly MemoryRecord[];
  /** Memórias do usuário nascem confirmadas. Falha vira evento `status` e devolve nulo. */
  addMemory: (text: string, kind: MemoryKind) => MemoryRecord | null;
  setMemoryStatus: (id: number, status: MemoryStatus) => MemoryRecord | null;
  editMemory: (id: number, text: string) => MemoryRecord | null;
  forgetMemory: (id: number) => boolean;
  /** Encolhe as saídas antigas de ferramenta do histórico e relata tokens antes e depois. */
  compactHistory: () => void;
  shutdown: () => Promise<void>;
}>;
