import { z } from "zod";
import { parseSse } from "../providers/sse.ts";

const CHAT_COMPLETIONS_PATH = "/v1/chat/completions";
const LOOPBACK_HOSTS: ReadonlySet<string> = new Set(["localhost", "::1", "[::1]"]);

/** Contadores do llama-server por pedido (campo `timings` da resposta). */
export type LlamaTimings = Readonly<{
  /** Tokens do prompt lidos agora (prefill), fora o que veio do cache. */
  promptN: number;
  /** Tokens do prompt reaproveitados do cache do slot. */
  cacheN: number;
  /** Tokens gerados. */
  predictedN: number;
  promptMs: number;
  predictedMs: number;
}>;

const TimingsSchema = z.object({
  timings: z.object({
    prompt_n: z.number().default(0),
    cache_n: z.number().default(0),
    predicted_n: z.number().default(0),
    prompt_ms: z.number().default(0),
    predicted_ms: z.number().default(0),
  }),
});

export type FetchGuardHandlers = Readonly<{
  onTimings: (timings: LlamaTimings) => void;
  /** Tentativa de sair da máquina; a chamada já foi recusada quando isto roda. */
  onRemoteAttempt: (target: string) => void;
}>;

export function isLoopbackHost(hostname: string): boolean {
  return LOOPBACK_HOSTS.has(hostname) || /^127(\.\d{1,3}){3}$/.test(hostname);
}

/** `timings` de um pedaço de resposta do llama-server; nulo se o pedaço não tem. */
export function extractTimings(data: unknown): LlamaTimings | null {
  const parsed = TimingsSchema.safeParse(data);
  if (!parsed.success) return null;
  const { timings } = parsed.data;
  return {
    promptN: timings.prompt_n,
    cacheN: timings.cache_n,
    predictedN: timings.predicted_n,
    promptMs: timings.prompt_ms,
    predictedMs: timings.predicted_ms,
  };
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/** Lê a cópia da resposta sem atrapalhar quem consome a original; erros aqui são ignorados. */
async function readTimings(
  body: ReadableStream<Uint8Array>,
  isStream: boolean,
  onTimings: (timings: LlamaTimings) => void,
): Promise<void> {
  try {
    if (!isStream) {
      const timings = extractTimings(parseJson(await new Response(body).text()));
      if (timings) onTimings(timings);
      return;
    }
    for await (const message of parseSse(body)) {
      if (message.data === "[DONE]") continue;
      const timings = extractTimings(parseJson(message.data));
      if (timings) onTimings(timings);
    }
  } catch {
    // Pedido cancelado no meio: os contadores desse pedaço simplesmente não chegam.
  }
}

function urlOf(input: string | URL | Request): URL {
  if (input instanceof Request) return new URL(input.url);
  return new URL(String(input));
}

/**
 * Troca o `fetch` global do processo: só a própria máquina (loopback) é alcançável, e as
 * respostas de chat do llama-server são copiadas para ler `prompt_n`, `cache_n` e
 * `predicted_n`. Qualquer outro destino (Anthropic, web) é recusado e relatado.
 * Devolve a função que restaura o `fetch` original.
 */
export function installFetchGuard(handlers: FetchGuardHandlers): () => void {
  const original = globalThis.fetch;
  const guarded = async (input: string | URL | Request, init?: RequestInit) => {
    const url = urlOf(input);
    if (!isLoopbackHost(url.hostname)) {
      const target = `${url.protocol}//${url.host}`;
      handlers.onRemoteAttempt(target);
      throw new Error(`Chamada remota bloqueada pelo benchmark: ${target}.`);
    }
    const response = await original(input, init);
    if (!url.pathname.endsWith(CHAT_COMPLETIONS_PATH) || !response.body) return response;
    const [forCaller, forProbe] = response.body.tee();
    const isStream = (response.headers.get("content-type") ?? "").includes("text/event-stream");
    void readTimings(forProbe, isStream, handlers.onTimings);
    return new Response(forCaller, {
      status: response.status,
      statusText: response.statusText,
      headers: response.headers,
    });
  };
  globalThis.fetch = Object.assign(guarded, { preconnect: original.preconnect });
  return () => {
    globalThis.fetch = original;
  };
}
