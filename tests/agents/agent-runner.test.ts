import { expect, test } from "bun:test";
import { z } from "zod";
import { listDirTool } from "../../src/tools/list-dir.ts";
import { defineTool } from "../../src/tools/registry.ts";
import { writeFileTool } from "../../src/tools/write-file.ts";
import { createFakeEngine } from "../fake-context-engine.ts";
import { agentFile, callStep, makeRunner, scripted, textStep } from "./support.ts";

const live = () => new AbortController().signal;
const request = (agentId: string, depth = 0, signal = live()) => ({
  agentId,
  task: "faça X",
  depth,
  signal,
});

test("allowlist: ferramenta fora da lista vira 'Ferramenta desconhecida'", async () => {
  const requests: { messages: readonly unknown[]; tools: readonly string[] }[] = [];
  const provider = scripted(
    [callStep("write_file", { path: "a.txt", content: "x" }), textStep("pronto")],
    requests,
  );
  const { runner, events } = await makeRunner({ provider, tools: [listDirTool, writeFileTool] });
  const result = await runner(request("explorer"));
  expect(result).toMatchObject({ ok: true, output: "pronto", steps: 2 });
  expect(requests[0]?.tools).toEqual(["list_dir"]);
  const completed = events.find((e) => e.type === "tool.completed");
  expect(completed).toMatchObject({ ok: false, agentRunId: result.runId });
  expect(completed && "output" in completed && completed.output).toContain(
    "Ferramenta desconhecida",
  );
});

test("emite agent.started e agent.completed no bus pai, sem conversa do subagente", async () => {
  const { runner, events } = await makeRunner({ provider: scripted([textStep("resumo")]) });
  const result = await runner(request("explorer"));
  const types = events.map((e) => e.type);
  expect(types).toEqual(["agent.started", "agent.completed"]);
  expect(events[0]).toMatchObject({ runId: result.runId, agentId: "explorer", depth: 0 });
  expect(events[1]).toMatchObject({ ok: true, summary: "resumo" });
});

test("profundidade e agente inexistente viram ok:false sem lançar", async () => {
  const { runner, events } = await makeRunner({ provider: scripted([]) });
  const deep = await runner(request("explorer", 2));
  expect(deep.ok).toBe(false);
  expect(deep.output).toContain("Limite de delegação");
  const missing = await runner(request("fantasma"));
  expect(missing.ok).toBe(false);
  expect(missing.output).toContain("Agente desconhecido");
  expect(events).toEqual([]);
});

test("saída vazia vira falha", async () => {
  const { runner } = await makeRunner({ provider: scripted([textStep("  ")]) });
  const result = await runner(request("explorer"));
  expect(result).toMatchObject({ ok: false, output: "o agente terminou sem resposta" });
});

test("cancelamento vira ok:false 'cancelado'", async () => {
  const controller = new AbortController();
  const provider = scripted([textStep("x")]);
  const { runner } = await makeRunner({ provider });
  controller.abort();
  const result = await runner(request("explorer", 0, controller.signal));
  expect(result).toMatchObject({ ok: false, output: "cancelado" });
});

test("erro do provedor vira ok:false com a mensagem", async () => {
  const provider = {
    id: "ruim",
    kind: "local" as const,
    maxOutputTokens: 4096,
    // biome-ignore lint/correctness/useYield: simula falha antes do primeiro evento
    streamChat: async function* () {
      throw new Error("servidor caiu");
    },
  };
  const { runner } = await makeRunner({ provider });
  const result = await runner(request("explorer"));
  expect(result).toMatchObject({ ok: false, output: "servidor caiu" });
});

test("contexto recuperado vai no user dentro de <contexto_recuperado>; erro segue sem ele", async () => {
  const requests: { messages: readonly unknown[]; tools: readonly string[] }[] = [];
  const withEngine = createFakeEngine();
  const ok = await makeRunner({ provider: scripted([textStep("a")], requests), withEngine });
  await ok.runner(request("explorer"));
  const user = JSON.stringify(requests[0]?.messages);
  expect(user).toContain("<contexto_recuperado>");
  expect(user).toContain("src/a.ts:1-3");

  const broken = createFakeEngine({
    assemble: async () => {
      throw new Error("índice quebrado");
    },
  });
  const failing = await makeRunner({ provider: scripted([textStep("a")]), withEngine: broken });
  const result = await failing.runner(request("explorer"));
  expect(result.ok).toBe(true);
  expect(failing.events.some((e) => e.type === "status")).toBe(true);
});

test("remote sem provedor remoto cai no local com aviso; com remoto usa o remoto", async () => {
  const userAgents = { "r.md": agentFile("remoto", ["read_file"], "remote") };
  const local = scripted([textStep("l")], [], "local-p");
  const remote = scripted([textStep("r")], [], "remote-p");
  const without = await makeRunner({ provider: local, userAgents });
  expect((await without.runner(request("remoto"))).providerId).toBe("local-p");
  expect(without.events.some((e) => e.type === "status")).toBe(true);
  const withRemote = await makeRunner({ provider: scripted([textStep("l")]), remote, userAgents });
  expect((await withRemote.runner(request("remoto"))).providerId).toBe("remote-p");
});

test("model auto roda no local (a escalada é do runSupervised)", async () => {
  const remote = scripted([textStep("r")], [], "remote-p");
  const { runner } = await makeRunner({
    provider: scripted([textStep("l")], [], "local-p"),
    remote,
  });
  expect((await runner(request("developer"))).providerId).toBe("local-p");
});

const delegationTool = (depth: number) =>
  defineTool({
    name: "delegate_task",
    description: `d${depth}`,
    risk: "internal",
    inputSchema: z.object({}),
    describeCall: () => "",
    run: async () => ({ ok: true, output: "" }),
  });

test("delegate_task só chega ao agente se depth + 1 < maxDepth, na profundidade do filho", async () => {
  const userAgents = { "o.md": agentFile("orquestra", ["read_file", "delegate_task"]) };
  const seen: { messages: readonly unknown[]; tools: readonly string[] }[] = [];
  const options = { userAgents, createDelegationTools: (d: number) => [delegationTool(d)] };
  const shallow = await makeRunner({ provider: scripted([textStep("a")], seen), ...options });
  await shallow.runner(request("orquestra", 0));
  expect(seen[0]?.tools).toEqual(["delegate_task"]);
  expect(shallow.events).toHaveLength(2);
  const deep = await makeRunner({ provider: scripted([textStep("a")], seen), ...options });
  await deep.runner(request("orquestra", 1));
  expect(seen[1]?.tools).toEqual([]);
});

test("providerTier força o degrau; strong sem modelo forte cai no local", async () => {
  const local = scripted([textStep("l"), textStep("l")], [], "local-p");
  const strong = scripted([textStep("s")], [], "strong-p");
  const remote = scripted([textStep("r")], [], "remote-p");
  const all = await makeRunner({ provider: local, strong, remote });
  const tier = (providerTier: "local" | "strong" | "remote") => ({
    ...request("developer"),
    providerTier,
  });
  expect((await all.runner(tier("strong"))).providerId).toBe("strong-p");
  expect((await all.runner(tier("remote"))).providerId).toBe("remote-p");
  expect((await all.runner(tier("local"))).providerId).toBe("local-p");
  const bare = await makeRunner({ provider: scripted([textStep("l")], [], "local-p") });
  expect((await bare.runner(tier("strong"))).providerId).toBe("local-p");
});

test("passo do subagente emite usage.recorded com custo no bus pai", async () => {
  const remote = scripted([textStep("r")], [], "anthropic:claude-opus-5-5");
  const { runner, events } = await makeRunner({
    provider: scripted([]),
    remote,
    keepUsageEvents: true,
  });
  await runner({ ...request("developer"), providerTier: "remote" });
  const usage = events.find((e) => e.type === "usage.recorded");
  expect(usage).toMatchObject({ providerId: "anthropic:claude-opus-5-5", inputTokens: 1 });
});

test("requireFinalAnswer: agente que esgota os passos ganha um passo para responder", async () => {
  const requests: { messages: readonly unknown[]; tools: readonly string[] }[] = [];
  const steps = [callStep("list_dir", { path: "." }), textStep("dossiê final")];
  const short = agentFile("curto", ["list_dir"]).replace(
    "model: local",
    "model: local\nmaxSteps: 1",
  );
  const { runner } = await makeRunner({
    provider: scripted(steps, requests),
    tools: [listDirTool],
    userAgents: { "curto.md": short },
  });
  const result = await runner({ ...request("curto"), requireFinalAnswer: true });
  expect(result).toMatchObject({ ok: true, output: "dossiê final", steps: 2 });
  // Mesmas ferramentas no passo extra: o prefixo do slot não muda.
  expect(requests[1]?.tools).toEqual(["list_dir"]);
  const fallback = await makeRunner({
    provider: scripted(steps),
    tools: [listDirTool],
    userAgents: { "curto.md": short },
  });
  expect((await fallback.runner(request("curto"))).ok).toBe(false);
});
