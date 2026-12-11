import type { SimeEvent } from "../events/types.ts";
import type { HarnessStatus } from "../harness/types.ts";
import {
  type ActivityState,
  createActivityState,
  finishedTurnSummary,
  reduceActivity,
} from "./activity-state.ts";
import { type RunningAgent, reduceAgents } from "./agent-panel.ts";
import {
  createScreenState,
  reduceScreen,
  type ScreenAction,
  type ScreenState,
} from "./screen-state.ts";

/**
 * Estado da tela num só redutor: cada evento do barramento vira um único desenho
 * (conversa, atividade e status juntos), o que importa no streaming.
 */
export type ChatState = Readonly<{
  screen: ScreenState;
  activity: ActivityState;
  status: HarnessStatus;
  agents: readonly RunningAgent[];
}>;

export type ChatAction =
  | ScreenAction
  | Readonly<{ kind: "bus"; event: SimeEvent; at: number; status: HarnessStatus }>
  | Readonly<{ kind: "status"; status: HarnessStatus }>;

export function createChatState(status: HarnessStatus): ChatState {
  return { screen: createScreenState(), activity: createActivityState(), status, agents: [] };
}

export function reduceChat(state: ChatState, action: ChatAction): ChatState {
  if (action.kind === "status") return { ...state, status: action.status };
  if (action.kind !== "bus") return { ...state, screen: reduceScreen(state.screen, action) };
  const { event, at } = action;
  const summary = finishedTurnSummary(state.activity, event, at);
  let screen = reduceScreen(state.screen, { kind: "event", event });
  if (summary) screen = reduceScreen(screen, { kind: "summary", text: summary });
  return {
    screen,
    activity: reduceActivity(state.activity, event, at),
    status: action.status,
    agents: reduceAgents(state.agents, event, at),
  };
}
