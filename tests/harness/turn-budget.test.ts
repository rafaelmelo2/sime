import { expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { createEventBus } from "../../src/events/bus.ts";
import { runTurn } from "../../src/harness/agent-loop.ts";
import { estimateHistoryTokens } from "../../src/harness/history-budget.ts";
import { messageBudgetFor } from "../../src/harness/turn-budget.ts";
import type { ChatMessage, ChatRequest, ModelProvider } from "../../src/providers/types.ts";
import { createDefaultToolRegistry } from "../../src/tools/index.ts";
import { makeContext, makeWorkspace } from "../helpers.ts";

const usage = { inputTokens: 1, outputTokens: 1, cacheWriteTokens: 0, cacheReadTokens: 0 };
const PAGE = `<div class="card"><h2>Hambúrguer artesanal</h2><p>Pão brioche e cheddar.</p></div>\n`;

/** Modelo que lê dois HTML grandes e escreve um terceiro no mesmo turno, como no site da hamburgueria. */
function siteBuilder(requests: ChatRequest[]): ModelProvider {
  const steps = [
    { name: "read_file", input: { path: "a.html" } },
    { name: "read_file", input: { path: "b.html" } },
    { name: "write_file", input: { path: "novo.html", content: PAGE.repeat(400) } },
  ];
  return {
    id: "local:fake",
    kind: "local",
    maxOutputTokens: 4096,
    contextTokens: 16_384,
    streamChat: async function* (request) {
      requests.push(request);
      const step = steps[requests.length - 1];
      if (step) yield { kind: "tool_call", call: { id: `c${requests.length}`, ...step } };
      yield { kind: "done", stopReason: step ? "tool_use" : "end_turn", usage };
    },
  };
}

test("turno longo com leituras grandes cabe na janela do modelo local a cada passo", async () => {
  const workspace = makeWorkspace();
  // ~45 KB cada: juntas passam de 16k tokens, como o read_file de sites/*/index.html.
  writeFileSync(join(workspace, "a.html"), PAGE.repeat(550));
  writeFileSync(join(workspace, "b.html"), PAGE.repeat(550));
  const requests: ChatRequest[] = [];
  const provider = siteBuilder(requests);
  const registry = createDefaultToolRegistry();
  const messages: ChatMessage[] = [
    { role: "system", content: "Você é o sime." },
    { role: "user", content: "Crie um site para uma hamburgueria teste." },
  ];

  await runTurn({
    provider,
    registry,
    messages,
    toolContext: makeContext(workspace),
    bus: createEventBus(),
  });

  const budget = messageBudgetFor(provider, registry.specs()) ?? 0;
  expect(requests).toHaveLength(4);
  for (const request of requests) {
    expect(estimateHistoryTokens(request.messages)).toBeLessThanOrEqual(budget);
  }
  const last = requests.at(-1)?.messages ?? [];
  expect(last[1]).toEqual(messages[1] as ChatMessage);
  const outputs = last.filter((message) => message.role === "tool").map((m) => m.content);
  expect(outputs[0]).toContain("omitida para caber no contexto");
  const writeCall = last.find(
    (message) => message.role === "assistant" && message.toolCalls[0]?.name === "write_file",
  );
  expect(JSON.stringify(writeCall)).toContain("omitido para caber no contexto");
});
