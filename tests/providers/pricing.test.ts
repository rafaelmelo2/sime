import { expect, test } from "bun:test";
import { estimateCostUsd, isRemoteProviderId } from "../../src/providers/pricing.ts";

const MILLION = 1_000_000;

test("Opus 5.5: entrada 4, saída 20, escrita de cache 5 e leitura 0,20 por milhão", () => {
  const usage = {
    inputTokens: MILLION,
    outputTokens: MILLION,
    cacheWriteTokens: MILLION,
    cacheReadTokens: MILLION,
  };
  expect(estimateCostUsd("remote", usage)).toBeCloseTo(4 + 20 + 5 + 0.2, 10);
});

test("modelo local não custa nada", () => {
  const usage = { inputTokens: 5000, outputTokens: 900, cacheWriteTokens: 0, cacheReadTokens: 0 };
  expect(estimateCostUsd("local", usage)).toBe(0);
});

test("id do provedor remoto é reconhecido pelo prefixo", () => {
  expect(isRemoteProviderId("anthropic:claude-opus-5-5")).toBe(true);
  expect(isRemoteProviderId("local:qwen")).toBe(false);
});
