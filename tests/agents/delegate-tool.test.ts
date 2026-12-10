import { expect, test } from "bun:test";
import type { AgentRunRequest, AgentRunResult } from "../../src/agents/types.ts";
import { createDelegateTool } from "../../src/tools/delegate-tool.ts";
import { MAX_TOOL_OUTPUT_CHARS } from "../../src/tools/limits.ts";
import { makeContext, makeWorkspace } from "../helpers.ts";
import { makeCatalog } from "./support.ts";

function fakeResult(ok: boolean, output: string): AgentResultFactory {
  return async (request) => ({
    runId: "r",
    agentId: request.agentId,
    ok,
    output,
    providerId: "p",
    steps: 1,
  });
}
type AgentResultFactory = (request: AgentRunRequest) => Promise<AgentRunResult>;

test("descrição lista os ids e a saída marca ok", async () => {
  const requests: AgentRunRequest[] = [];
  const catalog = await makeCatalog();
  const tool = createDelegateTool({
    runAgent: async (request) => {
      requests.push(request);
      return fakeResult(true, "feito")(request);
    },
    catalog,
    depth: 1,
  });
  expect(tool.spec.description).toContain("explorer");
  const context = makeContext(makeWorkspace());
  const outcome = await tool.invoke({ agent: "explorer", task: "olhe" }, context);
  expect(outcome).toEqual({ ok: true, output: "[agente explorer ok]\nfeito" });
  expect(requests[0]).toMatchObject({ depth: 1, task: "olhe", signal: context.signal });
});

test("falha e corte da saída longa", async () => {
  const catalog = await makeCatalog();
  const tool = createDelegateTool({
    runAgent: fakeResult(false, "x".repeat(MAX_TOOL_OUTPUT_CHARS * 2)),
    catalog,
    depth: 0,
  });
  const outcome = await tool.invoke({ agent: "explorer", task: "t" }, makeContext(makeWorkspace()));
  expect(outcome.ok).toBe(false);
  expect(outcome.output).toStartWith("[agente explorer falhou]");
  expect(outcome.output.length).toBeLessThan(MAX_TOOL_OUTPUT_CHARS + 100);
});

test("getSignal tem prioridade sobre o signal do contexto", async () => {
  const controller = new AbortController();
  let received: AbortSignal | undefined;
  const tool = createDelegateTool({
    runAgent: async (request) => {
      received = request.signal;
      return fakeResult(true, "ok")(request);
    },
    catalog: await makeCatalog(),
    depth: 0,
    getSignal: () => controller.signal,
  });
  await tool.invoke({ agent: "explorer", task: "t" }, makeContext(makeWorkspace()));
  expect(received).toBe(controller.signal);
});
