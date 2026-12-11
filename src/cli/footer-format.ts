import type { IndexProgress } from "../context/engine-types.ts";
import { formatUsd } from "./cost-format.ts";
import { formatIndexProgress } from "./screen-state.ts";

export type FooterInput = Readonly<{
  /** Estado do modelo já em palavras (`modelStatus`). */
  model: string;
  costUsd: number;
  indexProgress: IndexProgress | null;
  expandOutput: boolean;
  hasApproval: boolean;
  isBusy: boolean;
  rowsBelow: number;
  flash: string | null;
}>;

/** Esquerda do rodapé: modelo, custo e indexação; custo e indexação só quando existem. */
export function footerLeft(input: FooterInput): string {
  const segments = [input.model];
  if (input.costUsd > 0) segments.push(formatUsd(input.costUsd));
  if (input.indexProgress) segments.push(formatIndexProgress(input.indexProgress));
  return segments.join(" · ");
}

/** Direita do rodapé: aviso de poucos segundos ou a dica do momento. */
export function footerRight(input: FooterInput): string {
  if (input.flash) return input.flash;
  if (input.hasApproval) return "Esc interrompe o turno";
  if (input.rowsBelow > 0) return `↓ ${input.rowsBelow} linhas abaixo · End volta ao fim`;
  if (input.isBusy) return "Esc interrompe";
  return `/help comandos · Ctrl+O ${input.expandOutput ? "esconde" : "mostra"} saídas`;
}
