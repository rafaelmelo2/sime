import { DENIED_BY_POLICY_OUTPUT, USER_DENIED_OUTPUT_PREFIX } from "../../tools/registry.ts";
import { formatErrorMessage } from "../error-format.ts";
import type { PendingTool, ScreenItem } from "../screen-state.ts";
import { ACCENT_TEXT_COLOR, MUTED_COLOR, WARNING_COLOR } from "../theme.ts";
import { truncate } from "../tool-format.ts";
import { inlineRuns, markdownRows, wrapWithPrefix } from "./markdown-rows.ts";
import { EMPTY_ROW, type Row, type Run, type Style } from "./rows.ts";

const OUTPUT_MAX_LINES = 8;
const BODY_INDENT = 2;
const MUTED: Style = { color: MUTED_COLOR };
const DIM: Style = { dim: true };
const ACCENT: Style = { color: ACCENT_TEXT_COLOR };
const OK: Style = { color: "green" };
const FAIL: Style = { color: "red" };
const WARN: Style = { color: WARNING_COLOR };
const ERROR_TITLE: Style = { color: "red", bold: true };
const PLAN_TITLE: Style = { color: ACCENT_TEXT_COLOR, bold: true };

const MARK_STYLES: Readonly<Record<string, Style>> = { "✓": OK, "✗": FAIL, "…": WARN, "→": ACCENT };
const PLAN_MARK_PATTERN = /^\s*\d+\.\s(\S)/;

export type ToolState = "running" | "ok" | "error" | "denied";

const ICON_STYLES: Readonly<Record<ToolState, Style>> = {
  running: WARN,
  ok: OK,
  error: FAIL,
  denied: WARN,
};
const STATE_TAILS: Readonly<Record<ToolState, Run[]>> = {
  running: [],
  ok: [],
  error: [{ text: " (erro)", style: FAIL }],
  denied: [{ text: " (negado)", style: WARN }],
};

/** Recusa (sua ou da política de permissões) não é erro da ferramenta. */
export function toolState(ok: boolean, output: string): ToolState {
  if (ok) return "ok";
  const denied = output.startsWith(USER_DENIED_OUTPUT_PREFIX) || output === DENIED_BY_POLICY_OUTPUT;
  return denied ? "denied" : "error";
}

const indent = (columns: number): Run => ({ text: " ".repeat(columns) });

function plain(text: string, width: number, style?: Style, columns = BODY_INDENT): Row[] {
  return wrapWithPrefix([style ? { text, style } : { text }], width, [indent(columns)]);
}

/** Linha de ferramenta: o ícone é enfeite, o resumo é conteúdo. `icon` vem de fora no spinner. */
export function toolRow(label: string, state: ToolState, isNested: boolean, icon: string): Row {
  return {
    prefix: [indent(isNested ? 4 : 2), { text: icon, style: ICON_STYLES[state] }, { text: " " }],
    content: [{ text: label }, ...STATE_TAILS[state]],
    continues: false,
  };
}

function outputRows(output: string, width: number, isNested: boolean): Row[] {
  const lines = output.split("\n");
  const shown = lines.slice(0, OUTPUT_MAX_LINES);
  const hidden = lines.length - shown.length;
  const gutter: Run[] = [indent(isNested ? 6 : 4), { text: "│ ", style: MUTED }];
  const rows: Row[] = shown.map((line) => ({
    prefix: gutter,
    content: [{ text: truncate(line, Math.max(8, width - 8)), style: DIM }],
    continues: false,
  }));
  if (hidden > 0)
    rows.push({
      prefix: gutter,
      content: [{ text: `… (+${hidden} linhas)`, style: DIM }],
      continues: false,
    });
  return rows;
}

function toolItemRows(
  item: Extract<ScreenItem, { kind: "tool" }>,
  width: number,
  expand: boolean,
): Row[] {
  const state = toolState(item.ok, item.output);
  const icon = state === "ok" ? "✓" : state === "denied" ? "⊘" : "✗";
  const row = toolRow(item.summary, state, item.isNested, icon);
  if (!expand || item.output === "") return [row];
  return [row, ...outputRows(item.output, width, item.isNested)];
}

function userRows(text: string, width: number): Row[] {
  const rows = wrapWithPrefix([{ text }], width, [{ text: "› ", style: ACCENT }], [indent(2)]);
  return [EMPTY_ROW, ...rows];
}

function errorRows(text: string, width: number): Row[] {
  const { message, hint } = formatErrorMessage(text);
  return [
    EMPTY_ROW,
    {
      prefix: [indent(BODY_INDENT)],
      content: [{ text: "✗ Erro", style: ERROR_TITLE }],
      continues: false,
    },
    ...plain(message, width),
    ...(hint ? plain(hint, width, WARN) : []),
  ];
}

function agentRows(text: string, width: number): Row[] {
  const mark = text.charAt(0);
  const style = MARK_STYLES[mark];
  if (!style) return plain(`↳ ${text}`, width, DIM);
  const icon = mark === "→" ? "↳" : mark;
  return wrapWithPrefix(
    inlineRuns(text.slice(1).trimStart()),
    width,
    [indent(2), { text: `${icon} `, style }],
    [indent(4)],
  );
}

export function planRows(text: string, width: number): Row[] {
  const [title = "", ...tasks] = text.split("\n");
  return [
    EMPTY_ROW,
    ...plain(title, width, PLAN_TITLE, 0),
    ...tasks.flatMap((line) =>
      plain(line, width, MARK_STYLES[PLAN_MARK_PATTERN.exec(line)?.[1] ?? ""], 0),
    ),
  ];
}

/** Linhas de um item do histórico (menos o cabeçalho, que depende do tamanho da janela). */
export function itemRows(item: ScreenItem, width: number, expandOutput: boolean): Row[] {
  switch (item.kind) {
    case "tool":
      return toolItemRows(item, width, expandOutput);
    case "user":
      return userRows(item.text, width);
    case "assistant":
      return [EMPTY_ROW, ...markdownRows(item.text, width, BODY_INDENT)];
    case "agent":
      return agentRows(item.text, width);
    case "plan":
      return planRows(item.text, width);
    case "error":
      return errorRows(item.text, width);
    case "summary":
      return [EMPTY_ROW, ...plain(item.text, width, { color: "green", dim: true })];
    case "notice":
      return plain(item.text, width, WARN);
    case "header":
      return [];
  }
}

export function pendingToolRows(pending: readonly PendingTool[], spinnerGlyph: string): Row[] {
  return pending.map((tool) => toolRow(tool.summary, "running", tool.isNested, spinnerGlyph));
}

export function streamingRows(text: string, width: number): Row[] {
  if (text.trim() === "") return [];
  return [EMPTY_ROW, ...markdownRows(text, width, BODY_INDENT)];
}
