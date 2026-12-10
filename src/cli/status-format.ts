import type { IndexProgress } from "../context/engine-types.ts";
import type { ProviderChoice } from "../harness/types.ts";
import { formatUsd } from "./cost-format.ts";
import { formatIndexProgress } from "./screen-state.ts";

export type StatusBarInput = Readonly<{
  provider: ProviderChoice;
  modelId: string;
  costUsd: number;
  indexProgress: IndexProgress | null;
  expandOutput: boolean;
}>;

const PROVIDER_LABELS: Readonly<Record<ProviderChoice, string>> = {
  local: "local",
  remote: "opus",
};

/** Segmentos da barra de status, na ordem de exibição; custo e indexação só quando existem. */
export function buildStatusSegments(input: StatusBarInput): string[] {
  const segments = [PROVIDER_LABELS[input.provider], input.modelId];
  if (input.costUsd > 0) segments.push(formatUsd(input.costUsd));
  if (input.indexProgress) segments.push(formatIndexProgress(input.indexProgress));
  segments.push(`Ctrl+O saída: ${input.expandOutput ? "sim" : "não"}`);
  return segments;
}
