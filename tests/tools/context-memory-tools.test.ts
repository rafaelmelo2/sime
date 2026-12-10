import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import { openMemoryStore } from "../../src/memory/memory-store.ts";
import type { MemoryStore } from "../../src/memory/types.ts";
import { createContextTools } from "../../src/tools/context-tools.ts";
import { createSessionToolRegistry } from "../../src/tools/index.ts";
import { MAX_TOOL_OUTPUT_CHARS } from "../../src/tools/limits.ts";
import { createMemoryTools } from "../../src/tools/memory-tools.ts";
import { createToolRegistry, defineTool } from "../../src/tools/registry.ts";
import { createFakeEngine } from "../fake-context-engine.ts";
import { makeContext } from "../helpers.ts";

const context = makeContext("/ws");

describe("ferramentas de contexto", () => {
  const registry = createToolRegistry(createContextTools(createFakeEngine()));

  test("search_context mostra caminho:linhas, fontes, stale e avisos", async () => {
    const outcome = await registry.execute("search_context", { query: "a" }, context);
    expect(outcome.ok).toBe(true);
    expect(outcome.output).toContain("Aviso: vetores indisponíveis");
    expect(outcome.output).toContain("src/a.ts:1-3 (a) [fts+vector]");
    expect(outcome.output).toContain("desatualizado");
    expect(outcome.output).toContain("const a = 1;");
  });

  test("search_context corta a saída no limite", async () => {
    const huge = createFakeEngine();
    const big = {
      ...huge,
      search: async () => ({ hits: [], warnings: ["x".repeat(MAX_TOOL_OUTPUT_CHARS * 2)] }),
    };
    const outcome = await createToolRegistry(createContextTools(big)).execute(
      "search_context",
      { query: "a" },
      context,
    );
    expect(outcome.output.length).toBeLessThan(MAX_TOOL_OUTPUT_CHARS + 200);
  });

  test("find_symbol, trace_calls e project_overview", async () => {
    expect((await registry.execute("find_symbol", { name: "a" }, context)).output).toBe(
      "src/a.ts:1-3 function a",
    );
    const trace = await registry.execute(
      "trace_calls",
      { name: "a", direction: "callers" },
      context,
    );
    expect(trace.output).toContain("b (src/b.ts:5), chamada na linha 7");
    expect((await registry.execute("project_overview", {}, context)).output).toBe(
      "src/ (1 arquivo)",
    );
  });

  test("trace_calls rejeita profundidade fora de 1 a 3", async () => {
    const outcome = await registry.execute(
      "trace_calls",
      { name: "a", direction: "callers", depth: 9 },
      context,
    );
    expect(outcome.ok).toBe(false);
  });
});

describe("ferramentas de memória", () => {
  let dir: string;
  let memory: MemoryStore;
  const changes: unknown[] = [];
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "sime-memtools-"));
    memory = openMemoryStore(join(dir, "m.db"));
    changes.length = 0;
  });
  afterEach(() => {
    memory.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const build = () =>
    createToolRegistry(
      createMemoryTools({
        memory,
        workspace: "/ws",
        getSessionId: () => "s1",
        onMemoryChanged: (change) => changes.push(change),
      }),
    );

  test("remember grava como inferida, sem pedir aprovação, e avisa", async () => {
    const outcome = await build().execute(
      "remember",
      { text: "sempre usar bun", kind: "preference" },
      makeContext("/ws", false),
    );
    expect(outcome.ok).toBe(true);
    const [record] = memory.list({ workspace: "/ws" });
    expect(record).toMatchObject({ status: "inferred", scope: "workspace", source: "s1" });
    expect(changes).toEqual([{ action: "added", id: record?.id }]);
  });

  test("remember escopo global e recall acha pelo assunto", async () => {
    const registry = build();
    await registry.execute(
      "remember",
      { text: "preferir respostas curtas", kind: "preference", scope: "global" },
      context,
    );
    const found = await registry.execute("recall", { query: "respostas" }, context);
    expect(found.output).toContain("[global/preference/inferred] preferir respostas curtas");
    expect((await registry.execute("recall", { query: "zzzz" }, context)).output).toBe(
      "Nenhuma memória encontrada.",
    );
  });

  test("remember recusa segredo", async () => {
    const outcome = await build().execute(
      "remember",
      { text: "minha chave sk-ant-api03-abcdefghij", kind: "fact" },
      context,
    );
    expect(outcome.ok).toBe(false);
    expect(memory.list({ workspace: "/ws" })).toHaveLength(0);
  });
});

describe("política de risco e registry de sessão", () => {
  test("internal não pede aprovação; write pede", async () => {
    const make = (risk: "internal" | "write") =>
      defineTool({
        name: "t",
        description: "d",
        risk,
        inputSchema: z.object({}),
        describeCall: () => "x",
        run: async () => ({ ok: true, output: "ok" }),
      });
    const deny = makeContext("/ws", false);
    expect((await createToolRegistry([make("internal")]).execute("t", {}, deny)).ok).toBe(true);
    expect((await createToolRegistry([make("write")]).execute("t", {}, deny)).ok).toBe(false);
  });

  test("createSessionToolRegistry inclui só o que foi fornecido", () => {
    const base = { workspace: "/ws", getSessionId: () => "s", onMemoryChanged: () => {} };
    const names = (engine?: boolean) =>
      createSessionToolRegistry({ ...base, engine: engine ? createFakeEngine() : undefined })
        .specs()
        .map((spec) => spec.name);
    expect(names(false)).not.toContain("search_context");
    expect(names(true)).toEqual(
      expect.arrayContaining(["search_context", "find_symbol", "trace_calls", "project_overview"]),
    );
  });
});
