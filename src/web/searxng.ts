import { z } from "zod";
import { FETCH_TIMEOUT_MS, WEB_USER_AGENT } from "./fetch-page.ts";
import type { SearchProvider, SearchResult } from "./search-provider.ts";

const ResponseSchema = z.object({
  results: z.array(
    z.object({
      title: z.string().default(""),
      url: z.string(),
      content: z.string().default(""),
    }),
  ),
});

function isHttpUrl(url: string): boolean {
  return /^https?:\/\//i.test(url);
}

function buildSearchUrl(baseUrl: string, query: string): URL {
  const url = new URL("search", baseUrl.endsWith("/") ? baseUrl : `${baseUrl}/`);
  url.searchParams.set("q", query);
  url.searchParams.set("format", "json");
  return url;
}

async function requestJson(url: URL, signal: AbortSignal): Promise<unknown> {
  // Sem guarda SSRF de propósito: o usuário configura a instância (geralmente
  // http://localhost:8888) em `web.searxngUrl`, então o endereço é confiável.
  const response = await fetch(url, {
    signal: AbortSignal.any([signal, AbortSignal.timeout(FETCH_TIMEOUT_MS)]),
    headers: { "user-agent": WEB_USER_AGENT, accept: "application/json" },
  });
  if (!response.ok) {
    throw new Error(
      `SearXNG respondeu HTTP ${response.status}. Confira se o settings.yml habilita format json (veja o README).`,
    );
  }
  return response.json();
}

function toResults(payload: unknown, limit: number): SearchResult[] {
  const parsed = ResponseSchema.safeParse(payload);
  if (!parsed.success) {
    throw new Error(`Resposta do SearXNG fora do formato esperado: ${parsed.error.message}`);
  }
  return parsed.data.results
    .filter((item) => isHttpUrl(item.url))
    .slice(0, limit)
    .map((item) => ({ title: item.title.trim(), url: item.url, snippet: item.content.trim() }));
}

export function createSearxngProvider(baseUrl: string): SearchProvider {
  return {
    search: async (query, limit, signal) =>
      toResults(await requestJson(buildSearchUrl(baseUrl, query), signal), limit),
  };
}
