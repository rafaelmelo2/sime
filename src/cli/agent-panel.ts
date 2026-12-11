import type { SimeEvent } from "../events/types.ts";
import type { Row } from "./layout/rows.ts";
import { ACCENT_TEXT_COLOR } from "./theme.ts";
import { formatToolCall, truncate } from "./tool-format.ts";

/** Subagente rodando agora, para o painel sob a entrada (como o do Claude Code). */
export type RunningAgent = Readonly<{
  runId: string;
  agentId: string;
  doing: string;
  startedAt: number;
}>;

function update(
  agents: readonly RunningAgent[],
  runId: string | undefined,
  doing: string,
): readonly RunningAgent[] {
  if (!runId) return agents;
  return agents.map((agent) => (agent.runId === runId ? { ...agent, doing } : agent));
}

export function reduceAgents(
  agents: readonly RunningAgent[],
  event: SimeEvent,
  now: number,
): readonly RunningAgent[] {
  switch (event.type) {
    case "agent.started":
      return [
        ...agents.filter((agent) => agent.runId !== event.runId),
        { runId: event.runId, agentId: event.agentId, doing: event.task, startedAt: now },
      ];
    case "agent.completed":
      return agents.filter((agent) => agent.runId !== event.runId);
    case "turn.activity":
      // Fim do turno principal: o que sobrou de subagente acabou junto.
      if (event.phase === "idle" && !event.agentRunId) return [];
      return event.phase === "idle" ? agents : update(agents, event.agentRunId, event.message);
    case "tool.called":
      return update(agents, event.agentRunId, formatToolCall(event.tool, event.input));
    case "turn.cancelled":
    case "turn.failed":
    case "session.created":
    case "session.resumed":
      return [];
    default:
      return agents;
  }
}

const NAME = { color: ACCENT_TEXT_COLOR } as const;
const DIM = { dim: true } as const;

/** Uma linha por agente: nome, o que faz e há quanto tempo; cabe em `max` linhas. */
export function agentRows(
  agents: readonly RunningAgent[],
  now: number,
  columns: number,
  max: number,
): Row[] {
  if (agents.length === 0 || max <= 0) return [];
  const fits = agents.length <= max ? agents : agents.slice(0, Math.max(0, max - 1));
  const rows: Row[] = fits.map((agent) => {
    const seconds = Math.max(0, Math.floor((now - agent.startedAt) / 1000));
    const head = `  ↳ ${agent.agentId}`;
    const tail = ` · ${seconds}s`;
    const room = Math.max(0, columns - head.length - tail.length - 3);
    return {
      prefix: [],
      content: [
        { text: head, style: NAME },
        { text: ` · ${truncate(agent.doing.replace(/\s+/g, " "), room)}` },
        { text: tail, style: DIM },
      ],
      continues: false,
    };
  });
  const hidden = agents.length - fits.length;
  if (hidden > 0) {
    rows.push({
      prefix: [],
      content: [{ text: `  +${hidden} agentes`, style: DIM }],
      continues: false,
    });
  }
  return rows;
}
