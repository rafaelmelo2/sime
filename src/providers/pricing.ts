import type { ModelProvider, TokenUsage } from "./types.ts";

type ProviderKind = ModelProvider["kind"];

/** Preço em US$ por milhão de tokens; leitura e escrita de cache são tokens de entrada cobrados à parte. */
export type PricePerMillion = Readonly<{
  input: number;
  output: number;
  cacheWrite: number;
  cacheRead: number;
}>;

const TOKENS_PER_MILLION = 1_000_000;

/**
 * Fonte: tabela de preços oficial da Anthropic para o Claude Opus 5.5, consultada em 10/12/2026.
 * Escrita de cache com TTL de 5 min = 1,25x a entrada. O Opus é o único modelo remoto (SPEC §10),
 * então o preço vale por tipo de provedor; modelo novo exige atualizar esta tabela.
 */
export const PRICE_BY_PROVIDER_KIND: Readonly<Record<ProviderKind, PricePerMillion>> = {
  local: { input: 0, output: 0, cacheWrite: 0, cacheRead: 0 },
  remote: { input: 4, output: 20, cacheWrite: 5, cacheRead: 0.2 },
};

export function estimateCostUsd(kind: ProviderKind, usage: TokenUsage): number {
  const price = PRICE_BY_PROVIDER_KIND[kind];
  const dollars =
    usage.inputTokens * price.input +
    usage.outputTokens * price.output +
    usage.cacheWriteTokens * price.cacheWrite +
    usage.cacheReadTokens * price.cacheRead;
  return dollars / TOKENS_PER_MILLION;
}

/** Ids dos provedores remotos começam com o nome do fornecedor (ver `createAnthropicProvider`). */
export function isRemoteProviderId(providerId: string): boolean {
  return providerId.startsWith("anthropic:");
}
