import type { EventBus } from "../events/bus.ts";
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
  shutdown: () => Promise<void>;
}>;
