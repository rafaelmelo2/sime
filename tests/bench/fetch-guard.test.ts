import { afterEach, describe, expect, test } from "bun:test";
import {
  extractTimings,
  installFetchGuard,
  isLoopbackHost,
  type LlamaTimings,
} from "../../src/bench/fetch-guard.ts";

const original = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = original;
});

const FINAL_CHUNK = {
  choices: [],
  usage: { prompt_tokens: 5100, completion_tokens: 40 },
  timings: { prompt_n: 120, cache_n: 4980, predicted_n: 40, prompt_ms: 800, predicted_ms: 900 },
};

describe("extractTimings", () => {
  test("lê os contadores do llama-server", () => {
    expect(extractTimings(FINAL_CHUNK)).toEqual({
      promptN: 120,
      cacheN: 4980,
      predictedN: 40,
      promptMs: 800,
      predictedMs: 900,
    });
  });

  test("pedaço sem timings devolve nulo", () => {
    expect(extractTimings({ choices: [] })).toBeNull();
    expect(extractTimings(null)).toBeNull();
  });
});

test("isLoopbackHost", () => {
  for (const host of ["127.0.0.1", "127.8.0.1", "localhost", "[::1]"])
    expect(isLoopbackHost(host)).toBe(true);
  for (const host of ["api.anthropic.com", "10.0.0.1", "128.0.0.1"])
    expect(isLoopbackHost(host)).toBe(false);
});

describe("installFetchGuard", () => {
  test("recusa destino remoto antes de qualquer rede e avisa", async () => {
    let reached = false;
    globalThis.fetch = Object.assign(
      async () => {
        reached = true;
        return new Response("");
      },
      { preconnect: original.preconnect },
    );
    const remote: string[] = [];
    const restore = installFetchGuard({
      onTimings: () => {},
      onRemoteAttempt: (t) => remote.push(t),
    });
    await expect(
      fetch("https://api.anthropic.com/v1/messages", { method: "POST" }),
    ).rejects.toThrow(/Chamada remota bloqueada/);
    restore();
    expect(reached).toBe(false);
    expect(remote).toEqual(["https://api.anthropic.com"]);
  });

  test("copia o stream do chat local sem alterar o que o chamador lê", async () => {
    const body = `data: ${JSON.stringify({ choices: [{ delta: { content: "oi" } }] })}\n\ndata: ${JSON.stringify(FINAL_CHUNK)}\n\ndata: [DONE]\n\n`;
    globalThis.fetch = Object.assign(
      async () => new Response(body, { headers: { "content-type": "text/event-stream" } }),
      { preconnect: original.preconnect },
    );
    const timings: LlamaTimings[] = [];
    const restore = installFetchGuard({
      onTimings: (t) => timings.push(t),
      onRemoteAttempt: () => {},
    });
    const response = await fetch("http://127.0.0.1:4000/v1/chat/completions", { method: "POST" });
    expect(await response.text()).toBe(body);
    await Bun.sleep(10);
    restore();
    expect(timings.map((t) => t.cacheN)).toEqual([4980]);
  });
});
