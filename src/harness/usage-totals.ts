import type { SimeEvent } from "../events/types.ts";
import { isRemoteProviderId } from "../providers/pricing.ts";

export type UsageBucket = Readonly<{
  steps: number;
  inputTokens: number;
  outputTokens: number;
  cacheWriteTokens: number;
  cacheReadTokens: number;
  costUsd: number;
}>;

/** Totais da sessão, local e remoto separados (SPEC §10: custo visível). */
export type UsageTotals = Readonly<{ local: UsageBucket; remote: UsageBucket }>;

export type UsageRecorded = Extract<SimeEvent, { type: "usage.recorded" }>;

const EMPTY_BUCKET: UsageBucket = {
  steps: 0,
  inputTokens: 0,
  outputTokens: 0,
  cacheWriteTokens: 0,
  cacheReadTokens: 0,
  costUsd: 0,
};

function addToBucket(bucket: UsageBucket, event: UsageRecorded): UsageBucket {
  return {
    steps: bucket.steps + 1,
    inputTokens: bucket.inputTokens + event.inputTokens,
    outputTokens: bucket.outputTokens + event.outputTokens,
    cacheWriteTokens: bucket.cacheWriteTokens + event.cacheWriteTokens,
    cacheReadTokens: bucket.cacheReadTokens + event.cacheReadTokens,
    costUsd: bucket.costUsd + event.costUsd,
  };
}

export function emptyUsageTotals(): UsageTotals {
  return { local: EMPTY_BUCKET, remote: EMPTY_BUCKET };
}

export function addUsage(totals: UsageTotals, event: UsageRecorded): UsageTotals {
  return isRemoteProviderId(event.providerId)
    ? { ...totals, remote: addToBucket(totals.remote, event) }
    : { ...totals, local: addToBucket(totals.local, event) };
}

/** Soma os eventos `usage.recorded` de um log, para retomar a sessão com os totais certos. */
export function sumUsage(events: readonly SimeEvent[]): UsageTotals {
  let totals = emptyUsageTotals();
  for (const event of events) if (event.type === "usage.recorded") totals = addUsage(totals, event);
  return totals;
}
