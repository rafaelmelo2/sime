import type { SimeEvent, TurnPhase } from "../events/types.ts";
import type { ProviderChoice } from "../harness/types.ts";
import type { PendingTool } from "./screen-state.ts";

/**
 * Estado passageiro do turno e do modelo, só para a linha de atividade e o rodapé.
 * Nada daqui vai para o histórico da conversa.
 */
export type ModelState =
  | Readonly<{ kind: "unknown" }>
  | Readonly<{ kind: "loading"; since: number }>
  | Readonly<{ kind: "ready" }>
  | Readonly<{ kind: "asleep" }>;

export type TurnView = Readonly<{
  startedAt: number;
  phase: TurnPhase;
  /** Início da fase atual: a linha de atividade conta o tempo dela, não o do turno. */
  phaseStartedAt: number;
  message: string;
  /** Agente que está agindo agora; nulo = o orquestrador. */
  agent: string | null;
  failed: boolean;
}>;

export type ActivityState = Readonly<{
  turn: TurnView | null;
  reasoning: string;
  agents: Readonly<Record<string, string>>;
  model: ModelState;
  /** Modelo recém-carregado: a primeira leitura do prompt é a lenta (sem cache). */
  firstRead: boolean;
}>;

const REASONING_KEEP_CHARS = 2000;
/** Turno a partir disso ganha a linha "Pronto em Xs" no histórico. */
export const SUMMARY_MIN_MS = 10_000;

export function createActivityState(): ActivityState {
  return { turn: null, reasoning: "", agents: {}, model: { kind: "unknown" }, firstRead: false };
}

function startTurn(now: number): TurnView {
  return {
    startedAt: now,
    phase: "waiting-model",
    phaseStartedAt: now,
    message: "",
    agent: null,
    failed: false,
  };
}

function applyPhase(
  state: ActivityState,
  event: Extract<SimeEvent, { type: "turn.activity" }>,
  now: number,
): ActivityState {
  if (event.phase === "idle") return { ...state, turn: null, reasoning: "" };
  const turn = state.turn ?? startTurn(now);
  const agent = event.agentRunId ? (state.agents[event.agentRunId] ?? "subagente") : null;
  // Leu o prompt inteiro uma vez: daqui em diante o servidor reaproveita o cache.
  const finishedFirstRead =
    state.firstRead && turn.phase === "reading-prompt" && event.phase !== "reading-prompt";
  const restartsReasoning = event.phase === "reasoning" && turn.phase !== "reasoning";
  return {
    ...state,
    turn: {
      ...turn,
      phase: event.phase,
      phaseStartedAt: event.phase === turn.phase ? turn.phaseStartedAt : now,
      message: event.message,
      agent,
    },
    reasoning: restartsReasoning ? "" : state.reasoning,
    firstRead: state.firstRead && !finishedFirstRead,
  };
}

function reduceModel(state: ActivityState, event: SimeEvent, now: number): ActivityState {
  if (event.type === "model.loading") {
    return { ...state, model: { kind: "loading", since: now }, firstRead: true };
  }
  if (event.type === "model.loaded") return { ...state, model: { kind: "ready" }, firstRead: true };
  if (event.type === "model.unloaded") return { ...state, model: { kind: "asleep" } };
  return state;
}

export function reduceActivity(state: ActivityState, event: SimeEvent, now: number): ActivityState {
  switch (event.type) {
    case "user.message":
      return { ...state, turn: startTurn(now), reasoning: "" };
    case "turn.activity":
      return applyPhase(state, event, now);
    case "assistant.reasoning.delta":
      return { ...state, reasoning: (state.reasoning + event.text).slice(-REASONING_KEEP_CHARS) };
    case "turn.failed":
    case "turn.cancelled":
      return state.turn ? { ...state, turn: { ...state.turn, failed: true } } : state;
    case "agent.started":
      return { ...state, agents: { ...state.agents, [event.runId]: event.agentId } };
    case "agent.completed": {
      const { [event.runId]: _done, ...agents } = state.agents;
      return { ...state, agents };
    }
    default:
      return reduceModel(state, event, now);
  }
}

/** Texto "Pronto em 38s" quando `event` fecha um turno longo que deu certo; senão nulo. */
export function finishedTurnSummary(
  state: ActivityState,
  event: SimeEvent,
  now: number,
): string | null {
  if (event.type !== "turn.activity" || event.phase !== "idle" || !state.turn) return null;
  const elapsed = now - state.turn.startedAt;
  if (state.turn.failed || elapsed < SUMMARY_MIN_MS) return null;
  return `✓ Pronto em ${Math.round(elapsed / 1000)}s`;
}

function seconds(since: number, now: number): number {
  return Math.max(0, Math.floor((now - since) / 1000));
}

function phaseLabel(turn: TurnView, state: ActivityState, pending: readonly PendingTool[]): string {
  switch (turn.phase) {
    case "queued":
      return turn.message || "Na fila";
    case "retrieving-context":
      return "Buscando contexto do projeto";
    case "reading-prompt": {
      const label = turn.message || "Lendo o pedido";
      return state.firstRead
        ? `${label} (a primeira leitura demora; as próximas são rápidas)`
        : label;
    }
    case "waiting-model":
      return state.model.kind === "loading" ? "Carregando modelo" : "Pensando";
    case "reasoning":
      return "Pensando";
    case "responding":
      return "Escrevendo";
    case "running-tool": {
      const [first] = pending;
      if (pending.length > 1) return `Executando ${pending.length} ferramentas`;
      return first ? `Executando: ${first.summary}` : turn.message || "Executando";
    }
    default:
      return turn.message;
  }
}

export type ActivityLine = Readonly<{ text: string; isWaitingForPerson: boolean }>;

/** Linha de atividade: fase em palavras e segundos do turno; nula fora de turno. */
export function activityLine(
  state: ActivityState,
  pending: readonly PendingTool[],
  hasApproval: boolean,
  now: number,
): ActivityLine | null {
  const { turn } = state;
  if (!turn) return null;
  // Carregando o modelo, o relógio é o da carga (o mesmo do rodapé); senão, o da fase.
  const loading = turn.phase === "waiting-model" && state.model.kind === "loading";
  const since = loading && state.model.kind === "loading" ? state.model.since : turn.phaseStartedAt;
  const elapsed = `${seconds(since, now)}s`;
  if (hasApproval || turn.phase === "waiting-approval") {
    return { text: `Aguardando sua aprovação · ${elapsed}`, isWaitingForPerson: true };
  }
  const label = phaseLabel(turn, state, pending);
  const who = turn.agent ? `${turn.agent}: ` : "";
  return { text: `${who}${label} · ${elapsed}`, isWaitingForPerson: false };
}

/** Até `max` linhas recentes do raciocínio, só enquanto o modelo está pensando. */
export function reasoningTail(state: ActivityState, max = 2): string[] {
  if (state.turn?.phase !== "reasoning") return [];
  const lines = state.reasoning
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "");
  return lines.slice(-max);
}

const PROVIDER_LABELS: Readonly<Record<ProviderChoice, string>> = {
  local: "local",
  remote: "opus",
};

/** "local · Qwen…" sem repetir o provedor quando o id já vem com prefixo ("local:Qwen…"). */
export function modelLabel(provider: ProviderChoice, modelId: string): string {
  const label = PROVIDER_LABELS[provider];
  const bare = modelId.startsWith(`${label}:`) ? modelId.slice(label.length + 1) : modelId;
  return `${label} · ${bare}`;
}

/** Estado do modelo para o rodapé. */
export function modelStatus(
  state: ActivityState,
  provider: ProviderChoice,
  modelId: string,
  now: number,
): string {
  const base = modelLabel(provider, modelId);
  if (provider === "remote") return base;
  if (state.model.kind === "loading") {
    return `Carregando modelo · ${seconds(state.model.since, now)}s`;
  }
  if (state.model.kind === "asleep") return "Modelo em repouso, acorda quando você digitar";
  return state.model.kind === "ready" ? `${base} · pronto` : base;
}

/** Algo está se mexendo e a tela precisa redesenhar o spinner e os segundos. */
export function isAnimating(state: ActivityState): boolean {
  return state.turn !== null || state.model.kind === "loading";
}
