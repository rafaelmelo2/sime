import { afterAll, beforeAll, expect, test } from "bun:test";
import { createSearxngProvider } from "../../src/web/searxng.ts";

let server: ReturnType<typeof Bun.serve>;
let lastUrl = new URL("http://x/");

beforeAll(() => {
  server = Bun.serve({
    port: 0,
    fetch: (request) => {
      lastUrl = new URL(request.url);
      if (lastUrl.searchParams.get("q") === "proibido") return new Response("no", { status: 403 });
      if (lastUrl.searchParams.get("q") === "lixo") return Response.json({ outra: 1 });
      return Response.json({
        results: [
          { title: " Bun ", url: "https://bun.sh/", content: " Runtime rápido " },
          { title: "Local", url: "file:///etc/passwd", content: "não" },
          { title: "Dois", url: "https://exemplo.com/2" },
          { title: "Três", url: "http://exemplo.com/3", content: "x" },
        ],
      });
    },
  });
});

afterAll(() => server.stop(true));

const signal = new AbortController().signal;
const provider = () => createSearxngProvider(`http://127.0.0.1:${server.port}/`);

test("pede format=json, filtra URLs que não são http(s) e respeita o limite", async () => {
  const results = await provider().search("bun runtime", 2, signal);
  expect(lastUrl.pathname).toBe("/search");
  expect(lastUrl.searchParams.get("format")).toBe("json");
  expect(lastUrl.searchParams.get("q")).toBe("bun runtime");
  expect(results).toEqual([
    { title: "Bun", url: "https://bun.sh/", snippet: "Runtime rápido" },
    { title: "Dois", url: "https://exemplo.com/2", snippet: "" },
  ]);
});

test("HTTP de erro aponta o settings do format json", async () => {
  await expect(provider().search("proibido", 5, signal)).rejects.toThrow("format json");
});

test("resposta fora do formato falha com o motivo", async () => {
  await expect(provider().search("lixo", 5, signal)).rejects.toThrow("fora do formato");
});
