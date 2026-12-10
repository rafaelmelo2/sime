import { expect, test } from "bun:test";
import { validateAnthropicKey } from "../../src/setup/credentials.ts";

function fetchReturning(status: number) {
  const calls: { url: string; headers: Record<string, string> }[] = [];
  const fetchFn = async (url: string, init?: RequestInit) => {
    calls.push({ url, headers: init?.headers as Record<string, string> });
    return new Response("{}", { status });
  };
  return { fetchFn, calls };
}

test("200 é válida e envia os headers corretos", async () => {
  const { fetchFn, calls } = fetchReturning(200);
  expect(await validateAnthropicKey("k", fetchFn)).toBe(true);
  expect(calls[0]?.url).toBe("https://api.anthropic.com/v1/models");
  expect(calls[0]?.headers).toEqual({ "x-api-key": "k", "anthropic-version": "2023-06-01" });
});

test("401 e 403 são inválida", async () => {
  expect(await validateAnthropicKey("k", fetchReturning(401).fetchFn)).toBe(false);
  expect(await validateAnthropicKey("k", fetchReturning(403).fetchFn)).toBe(false);
});

test("outro status é erro com o status", async () => {
  await expect(validateAnthropicKey("k", fetchReturning(500).fetchFn)).rejects.toThrow("500");
});
