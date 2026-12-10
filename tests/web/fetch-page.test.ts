import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { fetchPage } from "../../src/web/fetch-page.ts";
import type { HostLookup } from "../../src/web/ssrf-guard.ts";

const PUBLIC_IP = "93.184.216.34";
let server: ReturnType<typeof Bun.serve>;
let lastUserAgent = "";

const HTML = "<html><head><title>Oi</title></head><body><h1>Olá</h1><p>Mundo</p></body></html>";

beforeAll(() => {
  server = Bun.serve({
    port: 0,
    fetch: async (request) => {
      const path = new URL(request.url).pathname;
      lastUserAgent = request.headers.get("user-agent") ?? "";
      if (path === "/html")
        return new Response(HTML, { headers: { "content-type": "text/html; charset=utf-8" } });
      if (path === "/big")
        return new Response("x".repeat(5000), { headers: { "content-type": "text/plain" } });
      if (path === "/image")
        return new Response("PNG", { headers: { "content-type": "image/png" } });
      if (path === "/hop") return Response.redirect("http://public.test/html", 302);
      if (path === "/to-loopback") return Response.redirect("http://127.0.0.1:9/segredo", 302);
      if (path === "/to-internal") return Response.redirect("http://interno.test/x", 302);
      if (path === "/to-metadata")
        return Response.redirect("http://169.254.169.254/latest/meta-data/", 302);
      if (path === "/loop") return Response.redirect("http://public.test/loop", 302);
      if (path === "/slow") {
        await Bun.sleep(2000);
        return new Response("tarde");
      }
      return new Response("não achei", { status: 404 });
    },
  });
});

afterAll(() => server.stop(true));

/** DNS falso: `public.test` é público, `interno.test` aponta para a rede privada. */
const lookup: HostLookup = async (host) => (host === "interno.test" ? ["10.0.0.7"] : [PUBLIC_IP]);

/** Redireciona qualquer host de teste para o servidor local; IP literal bloqueado nunca chega aqui. */
const fetcher = ((input: URL | string, init?: RequestInit) => {
  const url = new URL(String(input));
  return fetch(`http://127.0.0.1:${server.port}${url.pathname}`, init);
}) as typeof fetch;

const base = { signal: new AbortController().signal, lookup, fetcher };

describe("fetchPage", () => {
  test("baixa HTML, converte em texto e usa User-Agent genérico", async () => {
    const page = await fetchPage("http://public.test/html", base);
    expect(page.title).toBe("Oi");
    expect(page.text).toBe("# Olá\n\nMundo");
    expect(page.isTruncated).toBe(false);
    expect(lastUserAgent).toMatch(/^sime\/0\.\d+$/);
  });

  test("segue redirecionamento para host público", async () => {
    const page = await fetchPage("http://public.test/hop", base);
    expect(page.finalUrl).toBe("http://public.test/html");
  });

  test("redirect para IP literal privado, metadata ou host interno é bloqueado", async () => {
    for (const path of ["/to-loopback", "/to-metadata", "/to-internal"]) {
      await expect(fetchPage(`http://public.test${path}`, base)).rejects.toThrow("bloqueado");
    }
  });

  test("URL inicial interna é bloqueada antes de qualquer pedido", async () => {
    await expect(fetchPage("http://interno.test/html", base)).rejects.toThrow("bloqueado");
  });

  test("mais de 5 redirecionamentos falha", async () => {
    await expect(fetchPage("http://public.test/loop", base)).rejects.toThrow(
      "Redirecionamentos demais",
    );
  });

  test("corta o corpo no limite de bytes e avisa", async () => {
    const page = await fetchPage("http://public.test/big", { ...base, maxBytes: 1000 });
    expect(page.text.length).toBe(1000);
    expect(page.isTruncated).toBe(true);
  });

  test("recusa tipo de conteúdo fora da lista", async () => {
    await expect(fetchPage("http://public.test/image", base)).rejects.toThrow("image/png");
  });

  test("HTTP de erro vira falha com o status", async () => {
    await expect(fetchPage("http://public.test/nada", base)).rejects.toThrow("HTTP 404");
  });

  test("timeout interrompe e diz quanto esperou", async () => {
    await expect(fetchPage("http://public.test/slow", { ...base, timeoutMs: 100 })).rejects.toThrow(
      "Tempo esgotado",
    );
  });

  test("cancelamento pela ferramenta não é confundido com timeout", async () => {
    const controller = new AbortController();
    const pending = fetchPage("http://public.test/slow", { ...base, signal: controller.signal });
    setTimeout(() => controller.abort(), 50);
    const error = await pending.catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(Error);
    expect(String(error)).not.toContain("Tempo esgotado");
  });

  test("URL inválida diz o valor recebido", async () => {
    await expect(fetchPage("isso não é url", base)).rejects.toThrow("isso não é url");
  });
});
