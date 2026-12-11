import { homedir } from "node:os";
import { ACCENT_COLOR, ACCENT_TEXT_COLOR, MUTED_COLOR } from "../theme.ts";
import { truncate } from "../tool-format.ts";
import { choosePortrait, portraitFor } from "./portrait.ts";
import { EMPTY_ROW, type Row, type Run, runsWidth, type Style, textWidth } from "./rows.ts";

export type WelcomeInfo = Readonly<{
  version: string;
  description: string;
  model: string;
  workspace: string;
  index: string;
}>;

const BORDER: Style = { color: ACCENT_COLOR };
const TITLE: Style = { color: ACCENT_TEXT_COLOR, bold: true };
const DIM: Style = { dim: true };
const LABEL: Style = { color: MUTED_COLOR };
const BOLD: Style = { bold: true };
const PORTRAIT_GAP = 3;
const TITLE_TEXT = " sime ";

/** Mostra `~` no lugar da pasta pessoal. */
export function shortenHome(path: string, home = homedir()): string {
  return path === home || path.startsWith(`${home}/`) ? `~${path.slice(home.length)}` : path;
}

function field(label: string, value: string): Run[] {
  return [{ text: label.padEnd(9), style: LABEL }, { text: value }];
}

function textLines(info: WelcomeInfo, full: boolean): Run[][] {
  const title: Run[] = [
    { text: "sime", style: TITLE },
    { text: ` v${info.version}`, style: DIM },
  ];
  const facts = [
    field("Modelo", info.model),
    field("Pasta", shortenHome(info.workspace)),
    field("Índice", info.index),
  ];
  if (!full)
    return [
      title,
      ...facts,
      [{ text: "/ comandos · Esc interrompe · Ctrl+C duas vezes sai", style: DIM }],
    ];
  return [
    title,
    [{ text: info.description, style: DIM }],
    [],
    ...facts,
    [],
    [{ text: "Para começar", style: BOLD }],
    [{ text: "  Peça algo em linguagem natural" }],
    [{ text: "  /resume continua uma conversa anterior" }],
    [{ text: "  / mostra os comandos" }],
    [],
    [{ text: "Arraste para selecionar e copiar · roda ou PgUp/PgDn rola", style: DIM }],
    [{ text: "Esc interrompe · Ctrl+C duas vezes sai", style: DIM }],
  ];
}

/** Corta runs para caber em `width` colunas. */
function fit(runs: readonly Run[], width: number): Run[] {
  const kept: Run[] = [];
  let left = width;
  for (const run of runs) {
    if (left <= 0) break;
    const text = textWidth(run.text) <= left ? run.text : truncate(run.text, left);
    kept.push({ ...run, text });
    left -= textWidth(text);
  }
  return kept;
}

function borderRow(left: string, right: string, width: number, title = ""): Row {
  const fill = "─".repeat(Math.max(0, width - 2 - textWidth(title) - 1));
  const runs: Run[] = [{ text: `${left}─`, style: BORDER }];
  if (title !== "") runs.push({ text: title, style: TITLE });
  runs.push({ text: `${fill}${right}`, style: BORDER });
  return { prefix: runs, content: [], continues: false, decorative: true };
}

/**
 * Painel de abertura: borda roxa, retrato à esquerda quando a janela comporta, e o texto.
 * O retrato e a borda são enfeite; quem seleciona o painel copia só o texto.
 */
export function welcomeRows(info: WelcomeInfo, columns: number, rows: number): Row[] {
  const size = choosePortrait(rows, columns);
  const portrait = size ? portraitFor(size) : [];
  const portraitWidth = portrait[0]?.length ?? 0;
  const lines = textLines(info, size !== null);
  const height = Math.max(portrait.length, lines.length);
  const textStart = Math.max(0, Math.floor((portrait.length - lines.length) / 2));
  const leftWidth = portraitWidth > 0 ? portraitWidth + PORTRAIT_GAP : 1;
  const textWidthLeft = Math.max(1, columns - 2 - leftWidth - 2);
  const body: Row[] = [];
  for (let line = 0; line < height; line += 1) {
    const image =
      portrait[line] ?? (portraitWidth > 0 ? [{ text: " ".repeat(portraitWidth) }] : []);
    const prefix: Run[] = [{ text: "│", style: BORDER }, { text: " " }, ...image];
    if (portraitWidth > 0) prefix.push({ text: " ".repeat(PORTRAIT_GAP - 1) });
    const content = fit(lines[line - textStart] ?? [], textWidthLeft);
    const pad = Math.max(0, columns - runsWidth(prefix) - runsWidth(content) - 2);
    const suffix: Run[] = [{ text: `${" ".repeat(pad)} ` }, { text: "│", style: BORDER }];
    body.push({ prefix, content, suffix, continues: false, decorative: content.length === 0 });
  }
  return [
    borderRow("╭", "╮", columns, TITLE_TEXT),
    ...body,
    borderRow("╰", "╯", columns),
    EMPTY_ROW,
  ];
}

/** `/new` e `/resume`: uma linha só, sem retrato. */
export function compactHeaderRows(info: WelcomeInfo, resumed = false): Row[] {
  const what = resumed ? "Conversa retomada" : "Nova conversa";
  const text = `${what} · ${shortenHome(info.workspace)} · ${info.model}`;
  return [
    EMPTY_ROW,
    {
      prefix: [{ text: "  " }],
      content: [{ text, style: { color: ACCENT_TEXT_COLOR } }],
      continues: false,
    },
  ];
}
