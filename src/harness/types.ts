import type { AgentDefinition } from "../agents/types.ts";
import type { ContextReference, IndexStats } from "../context/engine-types.ts";
import type { EventBus } from "../events/bus.ts";
import type { McpServerStatus } from "../mcp/mcp-runtime.ts";
import type { MemoryKind, MemoryRecord, MemoryStatus } from "../memory/types.ts";
import type { PermissionDecision } from "../permissions/policy.ts";
import type { SessionSummary } from "../sessions/types.ts";
import type { ToolContext, ToolRisk } from "../tools/types.ts";
import type { ApprovalDecision } from "./approvals.ts";
import type { UsageTotals } from "./usage-totals.ts";

export type PermissionEntry = Readonly<{
  tool: string;
  risk: ToolRisk;
  decision: PermissionDecision;
  /** Verdadeiro quando não há regra do usuário e vale o padrão do risco. */
  isDefault: boolean;
}>;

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
  /**
   * A pessoa começou a digitar (chame a cada tecla; é barato). Zera o relógio de ociosidade
   * e, com o modelo local em repouso, já começa a carregá-lo em segundo plano (ADR 0008).
   */
  notifyUserActivity: () => void;
  /** Contexto de ferramenta sem o sinal, para os subagentes herdarem aprovação e permissões. */
  toolContextBase: () => Omit<ToolContext, "signal">;
  resolveApproval: (approvalId: string, decision: ApprovalDecision) => void;
  newSession: () => void;
  resumeSession: (sessionId: string) => void;
  listSessions: () => readonly SessionSummary[];
  selectProvider: (choice: ProviderChoice) => void;
  getStatus: () => HarnessStatus;
  /** Tokens e custo da sessão (inclui subagentes), local e remoto separados. */
  getUsageTotals: () => UsageTotals;
  getMcpServers: () => readonly McpServerStatus[];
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
  listAgents: () => readonly AgentDefinition[];
  /** Avisos do catálogo de agentes (arquivos do usuário ignorados). */
  getAgentWarnings: () => readonly string[];
  getPermissions: () => readonly PermissionEntry[];
  /** Falha (ferramenta desconhecida ou sem política) vira evento `status`. */
  setPermission: (tool: string, decision: PermissionDecision) => void;
  resetPermissions: (tool?: string) => void;
  shutdown: () => Promise<void>;
}>;
