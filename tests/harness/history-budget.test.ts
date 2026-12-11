import { describe, expect, test } from "bun:test";
import {
  estimateHistoryTokens,
  fitHistoryToBudget,
  omitOldToolOutputs,
  omittedToolOutput,
  trimOldContexts,
} from "../../src/harness/history-budget.ts";
import type { ChatMessage } from "../../src/providers/types.ts";

const BIG = "x".repeat(3500);

function turn(index: number, withTool: boolean): ChatMessage[] {
  const messages: ChatMessage[] = [{ role: "user", content: `pedido ${index}` }];
  if (withTool) {
    messages.push({
      role: "assistant",
      content: "",
      toolCalls: [{ id: `c${index}`, name: "read_file", input: { path: "a" } }],
    });
    messages.push({
      role: "tool",
      toolCallId: `c${index}`,
      toolName: "read_file",
      content: BIG,
      isError: false,
    });
  }
  messages.push({ role: "assistant", content: `resposta ${index}`, toolCalls: [] });
  return messages;
}

const conversation = (turns: number): ChatMessage[] =>
  Array.from({ length: turns }, (_, index) => turn(index, true)).flat();

function assertPairsIntact(messages: readonly ChatMessage[]): void {
  const answered = new Set<string>();
  const called = new Set<string>();
  for (const message of messages) {
    if (message.role === "assistant") for (const call of message.toolCalls) called.add(call.id);
    if (message.role === "tool") {
      expect(called.has(message.toolCallId)).toBe(true);
      answered.add(message.toolCallId);
    }
  }
  expect([...called].sort()).toEqual([...answered].sort());
}

describe("fitHistoryToBudget", () => {
  test("cabendo no orçamento, devolve igual", () => {
    const messages = conversation(2);
    expect(fitHistoryToBudget(messages, 100_000)).toEqual(messages);
  });

  test("passo 1: encolhe saídas antigas e preserva as dos 2 últimos turnos", () => {
    const messages = conversation(4);
    const budget = estimateHistoryTokens(messages) - 1000;
    const fitted = fitHistoryToBudget(messages, budget);
    expect(fitted).toHaveLength(messages.length);
    const tools = fitted.filter((m) => m.role === "tool");
    expect(tools[0]?.content).toBe(omittedToolOutput("read_file"));
    expect(tools[1]?.content).toBe(omittedToolOutput("read_file"));
    expect(tools[2]?.content).toBe(BIG);
    expect(tools[3]?.content).toBe(BIG);
    assertPairsIntact(fitted);
  });

  test("passo 2: remove turnos inteiros mais antigos, sem órfãos", () => {
    const messages = conversation(6);
    const fitted = fitHistoryToBudget(messages, 2200);
    expect(fitted[0]?.role).toBe("user");
    expect(fitted.length).toBeLessThan(messages.length);
    expect(fitted.at(-1)).toEqual(messages.at(-1));
    assertPairsIntact(fitted);
  });

  test("passo 3: o último turno fica mesmo estourando o orçamento", () => {
    const messages = conversation(3);
    const fitted = fitHistoryToBudget(messages, 1);
    expect(fitted).toEqual(turn(2, true));
  });

  test("omitOldToolOutputs é idempotente", () => {
    const once = omitOldToolOutputs(conversation(4));
    expect(omitOldToolOutputs(once)).toEqual(once);
  });

  test("acima do orçamento, contextos antigos saem de uma vez até a metade, do mais antigo", () => {
    const context = "y".repeat(4000);
    const messages: ChatMessage[] = [0, 1, 2, 3].flatMap((index) => [
      { role: "user", content: `pedido ${index}`, retrievedContext: context },
      { role: "assistant", content: `resposta ${index}`, toolCalls: [] },
    ]);
    const total = estimateHistoryTokens(messages);
    expect(trimOldContexts(messages, total)).toEqual(messages);
    const trimmed = trimOldContexts(messages, total - 100);
    const contexts = trimmed.map((m) => (m.role === "user" ? m.retrievedContext : "-"));
    expect(contexts).toEqual([undefined, "-", undefined, "-", undefined, "-", context, "-"]);
    expect(estimateHistoryTokens(trimmed)).toBeLessThanOrEqual((total - 100) / 2);
    // Guardado no histórico, o turno seguinte (com um contexto novo) cabe sem cortar de novo.
    const next: ChatMessage[] = [
      ...trimmed,
      { role: "user", content: "pedido 4", retrievedContext: context },
    ];
    expect(trimOldContexts(next, total - 100)).toEqual(next);
    // O da última mensagem nunca sai, mesmo sem caber.
    expect(trimOldContexts(messages, 1).at(-2)).toMatchObject({ retrievedContext: context });
  });
});
