import { formatPlan } from "../agent-format.ts";
import type { ScreenItem, ScreenState } from "../screen-state.ts";
import { itemRows, pendingToolRows, planRows, streamingRows } from "./history-rows.ts";
import type { Row } from "./rows.ts";
import { compactHeaderRows, type WelcomeInfo, welcomeRows } from "./welcome-rows.ts";

export type ConversationInput = Readonly<{
  screen: ScreenState;
  columns: number;
  terminalRows: number;
  welcome: WelcomeInfo;
  spinnerGlyph: string;
}>;

type Cached = Readonly<{ columns: number; expand: boolean; rows: Row[] }>;

/** Itens do histórico não mudam: as linhas são calculadas uma vez por largura. */
const cache = new WeakMap<ScreenItem, Cached>();

function cachedRows(item: ScreenItem, columns: number, expand: boolean): Row[] {
  const hit = cache.get(item);
  if (hit && hit.columns === columns && hit.expand === expand) return hit.rows;
  const rows = itemRows(item, columns, expand);
  cache.set(item, { columns, expand, rows });
  return rows;
}

let lastStreaming: Readonly<{ text: string; columns: number; rows: Row[] }> | null = null;

/** O spinner redesenha a tela 10 vezes por segundo; o texto em streaming só muda com delta. */
function cachedStreaming(text: string, columns: number): Row[] {
  if (lastStreaming && lastStreaming.text === text && lastStreaming.columns === columns) {
    return lastStreaming.rows;
  }
  const rows = streamingRows(text, columns);
  lastStreaming = { text, columns, rows };
  return rows;
}

let lastWelcome: Readonly<{ key: string; rows: Row[] }> | null = null;

/** O painel só muda com o tamanho da janela ou com os dados; linhas iguais não redesenham. */
function cachedWelcome(info: WelcomeInfo, columns: number, terminalRows: number): Row[] {
  const key = JSON.stringify([info, columns, terminalRows]);
  if (lastWelcome?.key === key) return lastWelcome.rows;
  const rows = welcomeRows(info, columns, terminalRows);
  lastWelcome = { key, rows };
  return rows;
}

function headerRows(item: ScreenItem, input: ConversationInput): Row[] {
  if (item.kind !== "header") return [];
  const info = { ...input.welcome, workspace: item.workspace };
  if (item.variant !== "welcome") return compactHeaderRows(info, item.variant === "resumed");
  return cachedWelcome(info, input.columns, input.terminalRows);
}

/** Todas as linhas da conversa, do painel de abertura ao texto que está chegando. */
export function conversationRows(input: ConversationInput): Row[] {
  const { screen, columns } = input;
  const rows: Row[] = [];
  for (const item of screen.history) {
    if (item.kind === "header") rows.push(...headerRows(item, input));
    else rows.push(...cachedRows(item, columns, screen.expandOutput));
  }
  rows.push(...pendingToolRows(screen.pendingTools, input.spinnerGlyph));
  if (screen.plan) rows.push(...planRows(formatPlan(screen.plan), columns));
  rows.push(...cachedStreaming(screen.streaming, columns));
  return rows;
}
