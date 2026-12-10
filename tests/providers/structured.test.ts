import { expect, test } from "bun:test";
import { z } from "zod";
import { completeStructured } from "../../src/providers/structured.ts";
import { createFakeProvider } from "../fake-provider.ts";

const schema = z.object({ n: z.number() });
const base = (provider: ReturnType<typeof createFakeProvider>["provider"]) => ({
  provider,
  messages: [{ role: "user" as const, content: "x" }],
  schema,
  name: "num",
  maxOutputTokens: 50,
  signal: new AbortController().signal,
});

test("parse na primeira tentativa e envia o schema", async () => {
  const { provider, requests } = createFakeProvider(['{"n":1}']);
  expect(await completeStructured(base(provider))).toEqual({ n: 1 });
  expect(requests).toHaveLength(1);
  expect(requests[0]?.responseFormat?.name).toBe("num");
});

test("tira cerca de código", async () => {
  const { provider } = createFakeProvider(['```json\n{"n":2}\n```']);
  expect(await completeStructured(base(provider))).toEqual({ n: 2 });
});

test("repete uma vez com o erro de validação", async () => {
  const { provider, requests } = createFakeProvider(['{"n":"a"}', '{"n":3}']);
  expect(await completeStructured(base(provider))).toEqual({ n: 3 });
  expect(requests).toHaveLength(2);
  const retry = requests[1]?.messages.at(-1);
  expect(retry?.content).toContain("n:");
});

test("falha duas vezes lança com texto e motivo", async () => {
  const { provider } = createFakeProvider(["lixo", "mais lixo"]);
  await expect(completeStructured(base(provider))).rejects.toThrow(/JSON inválido.*mais lixo/s);
});
