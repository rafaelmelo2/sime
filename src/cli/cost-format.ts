import type { UsageBucket, UsageTotals } from "../harness/usage-totals.ts";

const USD_DECIMALS = 4;

export function formatUsd(value: number): string {
  return `US$ ${value.toFixed(USD_DECIMALS)}`;
}

export function totalCostUsd(totals: UsageTotals): number {
  return totals.local.costUsd + totals.remote.costUsd;
}

function formatBucket(label: string, bucket: UsageBucket): string {
  const tokens = `${bucket.inputTokens} entrada, ${bucket.outputTokens} saída`;
  const cache = `cache: ${bucket.cacheWriteTokens} escrita, ${bucket.cacheReadTokens} leitura`;
  return `  ${label}: ${bucket.steps} passos, ${tokens}, ${cache}, ${formatUsd(bucket.costUsd)}`;
}

/** Texto do `/cost`: tokens por provedor e custo da sessão em US$ com 4 casas. */
export function formatCost(harness: { getUsageTotals: () => UsageTotals }): string {
  const totals = harness.getUsageTotals();
  return [
    "Uso da sessão (inclui subagentes):",
    formatBucket("Local (grátis)", totals.local),
    formatBucket("Claude Opus", totals.remote),
    `Custo total: ${formatUsd(totalCostUsd(totals))}`,
  ].join("\n");
}
