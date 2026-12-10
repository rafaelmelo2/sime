import type { ChatRequest, ModelProvider } from "../src/providers/types.ts";

/** Provedor falso: responde com os textos na ordem e guarda as requisições. */
export function createFakeProvider(replies: readonly string[]) {
  const requests: ChatRequest[] = [];
  const provider: ModelProvider = {
    id: "fake",
    kind: "local",
    maxOutputTokens: 4096,
    streamChat: async function* (request) {
      requests.push(request);
      const text = replies[Math.min(requests.length - 1, replies.length - 1)] ?? "";
      yield { kind: "text", text };
      yield {
        kind: "done",
        stopReason: "end_turn",
        usage: { inputTokens: 1, outputTokens: 1, cacheWriteTokens: 0, cacheReadTokens: 0 },
      };
    },
  };
  return { provider, requests };
}
