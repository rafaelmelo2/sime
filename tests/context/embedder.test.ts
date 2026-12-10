import { afterAll, expect, test } from "bun:test";
import { createLlamaEmbedder, QUERY_INSTRUCTION } from "../../src/context/embedder.ts";

const requests: { input: string[] }[] = [];
let vectorSize = 4;
const server = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  async fetch(request) {
    const body = (await request.json()) as { input: string[] };
    requests.push(body);
    if (body.input[0] === "erro") return new Response("quebrou", { status: 500 });
    const data = body.input.map((_text, index) => ({
      index,
      embedding: Array.from({ length: vectorSize }, () => 3 * (index + 1)),
    }));
    return Response.json({ data });
  },
});
afterAll(() => server.stop(true));
const baseUrl = `http://127.0.0.1:${server.port}`;

test("documentos em lotes de 16, crus e normalizados", async () => {
  requests.length = 0;
  const embedder = createLlamaEmbedder({ baseUrl, dimensions: 4 });
  const texts = Array.from({ length: 20 }, (_, i) => `doc ${i}`);
  const vectors = await embedder.embedDocuments(texts);
  expect(vectors.length).toBe(20);
  expect(requests.map((r) => r.input.length)).toEqual([16, 4]);
  expect(requests[0]?.input[0]).toBe("doc 0");
  const norm = Math.hypot(...(vectors[0] ?? []));
  expect(norm).toBeCloseTo(1, 5);
});

test("consulta leva o prefixo de instrução", async () => {
  requests.length = 0;
  const embedder = createLlamaEmbedder({ baseUrl, dimensions: 4 });
  await embedder.embedQuery("onde carrega a config");
  expect(requests[0]?.input[0]).toBe(`${QUERY_INSTRUCTION}onde carrega a config`);
});

test("dimensão errada e HTTP de erro viram exceção com contexto", async () => {
  const embedder = createLlamaEmbedder({ baseUrl, dimensions: 8 });
  await expect(embedder.embedQuery("x")).rejects.toThrow(/4 dimensões; esperado 8/);
  vectorSize = 4;
  const ok = createLlamaEmbedder({ baseUrl, dimensions: 4 });
  await expect(ok.embedDocuments(["erro"])).rejects.toThrow(/HTTP 500/);
});

test("resposta fora do formato é rejeitada", async () => {
  const bad = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch: () => Response.json({ oops: 1 }),
  });
  const embedder = createLlamaEmbedder({ baseUrl: `http://127.0.0.1:${bad.port}`, dimensions: 4 });
  await expect(embedder.embedQuery("x")).rejects.toThrow();
  bad.stop(true);
});
