import type { ActivityLine } from "../activity-state.ts";
import type { InputBuffer } from "../input-buffer.ts";
import type { PendingApproval } from "../screen-state.ts";
import { ACCENT_COLOR, ACCENT_TEXT_COLOR, MUTED_COLOR, WARNING_COLOR } from "../theme.ts";
import { truncate } from "../tool-format.ts";
import { wrapWithPrefix } from "./markdown-rows.ts";
import { graphemes, type Row, type Run, type Style, textWidth } from "./rows.ts";

const INPUT_MAX_ROWS = 4;
const QUEUE_MAX_ROWS = 3;
const REASONING_GUTTER = "  │ ";
const SUMMARY_MAX_ROWS = 8;

/** O que a ferramenta vai fazer, em palavras; o resumo abaixo diz onde e quanto. */
const APPROVAL_ACTIONS: Readonly<Record<string, string>> = {
  write_file: "crie ou sobrescreva um arquivo",
  edit_file: "edite um arquivo",
  run_command: "rode um comando",
  write_docx: "grave um documento Word",
  write_xlsx: "grave uma planilha",
};

export function approvalTitle(tool: string): string {
  return `Permitir que o sime ${APPROVAL_ACTIONS[tool] ?? `use ${tool}`}?`;
}
const ACCENT: Style = { color: ACCENT_TEXT_COLOR };
const BORDER: Style = { color: ACCENT_COLOR };
const MUTED: Style = { color: MUTED_COLOR };
const DIM: Style = { dim: true };
const WARN: Style = { color: WARNING_COLOR };
const WARN_BOLD: Style = { color: WARNING_COLOR, bold: true };
const CURSOR: Style = { inverse: true };

export type FooterView = Readonly<{ left: string; right: string; isFlash: boolean }>;

export type BottomInput = Readonly<{
  columns: number;
  activity: ActivityLine | null;
  spinnerGlyph: string;
  reasoning: readonly string[];
  queued: readonly string[];
  input: InputBuffer;
  placeholder: string;
  approval: PendingApproval | null;
  footer: FooterView;
  /** Paleta do "/": logo acima da entrada. */
  menu?: readonly Row[];
  /** Tela de escolha (ex.: /resume) no lugar da entrada. */
  inputOverride?: readonly Row[] | null;
  /** Painel de agentes, entre a entrada e o rodapé. */
  below?: readonly Row[];
  /** Altura máxima da entrada; o resto rola junto com o cursor. */
  inputMaxRows?: number;
}>;

const line = (runs: Run[]): Row => ({ prefix: [], content: runs, continues: false });

function activityRows(input: BottomInput): Row[] {
  const { activity, columns } = input;
  if (!activity) return [];
  const head: Row = activity.isWaitingForPerson
    ? line([{ text: `◆ ${truncate(activity.text, columns - 3)}`, style: WARN }])
    : line([
        { text: `${input.spinnerGlyph} `, style: ACCENT },
        { text: truncate(activity.text, columns - 3) },
      ]);
  const thoughts = input.reasoning.map((text) =>
    line([
      { text: REASONING_GUTTER, style: MUTED },
      { text: truncate(text, columns - REASONING_GUTTER.length - 1), style: MUTED },
    ]),
  );
  return [head, ...thoughts];
}

function queueRows(queued: readonly string[], columns: number): Row[] {
  const shown = queued.slice(0, QUEUE_MAX_ROWS).map((text) =>
    line([
      { text: "› ", style: DIM },
      { text: truncate(text.replace(/\s+/g, " "), columns - 14), style: DIM },
      { text: "  na fila", style: ACCENT },
    ]),
  );
  const hidden = queued.length - shown.length;
  return hidden > 0 ? [...shown, line([{ text: `  +${hidden} na fila`, style: DIM }])] : shown;
}

function ruleRow(columns: number, style: Style): Row {
  return line([{ text: "─".repeat(Math.max(1, columns)), style }]);
}

function inputRows(input: BottomInput): Row[] {
  const prompt: Run[] = [{ text: "› ", style: ACCENT }];
  const { text, cursor } = input.input;
  if (text === "") {
    return [
      line([...prompt, { text: " ", style: CURSOR }, { text: input.placeholder, style: DIM }]),
    ];
  }
  // O cursor é o caractere sob ele em vídeo inverso; no fim da linha, um espaço.
  const [under = ""] = graphemes(text.slice(cursor));
  const atLineEnd = under === "" || under === "\n";
  const runs: Run[] = [
    { text: text.slice(0, cursor) },
    { text: atLineEnd ? " " : under, style: CURSOR },
    { text: text.slice(cursor + (atLineEnd ? 0 : under.length)) },
  ].filter((run) => run.text !== "");
  const rows = wrapWithPrefix(runs, input.columns - 1, prompt, [{ text: "  " }]);
  const maxRows = input.inputMaxRows ?? INPUT_MAX_ROWS;
  const cursorRow = rows.findIndex((row) => row.content.some((run) => run.style === CURSOR));
  // Mostra as últimas linhas, a não ser que o cursor esteja antes delas.
  const start = Math.max(0, Math.min(rows.length - maxRows, cursorRow));
  return rows.slice(start, start + maxRows);
}

function approvalRows(approval: PendingApproval, columns: number): Row[] {
  const summary = wrapWithPrefix([{ text: approval.summary }], columns, [{ text: "  " }]);
  const visible = summary.slice(0, SUMMARY_MAX_ROWS);
  if (summary.length > SUMMARY_MAX_ROWS) visible.push(line([{ text: "  …", style: DIM }]));
  const option = (key: string, label: string): Run[] => [
    { text: key, style: WARN_BOLD },
    { text: ` ${label}     ` },
  ];
  return [
    line([{ text: `  ${approvalTitle(approval.tool)}`, style: WARN_BOLD }]),
    ...visible,
    line([
      { text: "  " },
      ...option("s", "Sim, desta vez"),
      ...option("a", "Sim, sempre neste projeto"),
      ...option("n", "Não"),
    ]),
  ];
}

/** O que sobra no mínimo para a direita do rodapé quando a esquerda é longa. */
const FOOTER_RIGHT_MIN = 12;

/** A esquerda (estado do modelo) tem prioridade; a dica ou o aviso da direita se encolhe. */
function footerRow(footer: FooterView, columns: number): Row {
  // Um espaço à esquerda; a direita encosta na última coluna (largura inteira da janela).
  const available = Math.max(0, columns - 1);
  const rightWanted = Math.min(textWidth(footer.right), FOOTER_RIGHT_MIN);
  const left = truncate(footer.left, Math.max(0, available - rightWanted - 2));
  const right = truncate(footer.right, Math.max(0, available - textWidth(left) - 2));
  const gap = " ".repeat(Math.max(0, available - textWidth(left) - textWidth(right)));
  return line([
    { text: ` ${left}`, style: DIM },
    { text: gap },
    { text: right, style: footer.isFlash ? ACCENT : DIM },
  ]);
}

/** Parte de baixo da tela: atividade, fila, entrada (ou aprovação) entre linhas, rodapé. */
export function bottomRows(input: BottomInput): Row[] {
  const { columns, approval } = input;
  // Roxo com a entrada ativa; amarelo quando a vez é da aprovação.
  const rule = ruleRow(columns, approval ? WARN : BORDER);
  const middle = approval
    ? approvalRows(approval, columns)
    : (input.inputOverride ?? inputRows(input));
  return [
    ...activityRows(input),
    ...queueRows(input.queued, columns),
    ...(input.menu ?? []),
    rule,
    ...middle,
    rule,
    ...(input.below ?? []),
    footerRow(input.footer, columns),
  ];
}
