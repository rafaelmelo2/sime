import { describe, expect, test } from "bun:test";
import { executeCommand } from "../../src/cli/commands.ts";
import type { Harness } from "../../src/harness/types.ts";
import { createFakeHarness } from "./fake-harness.ts";

const SESSIONS = [
  {
    id: "a",
    workspace: "/ws",
    createdAt: "2026-01-01T10:00:00Z",
    updatedAt: "2026-01-01T10:00:00Z",
    title: "primeira",
  },
  {
    id: "b",
    workspace: "/ws",
    createdAt: "2026-01-02T10:00:00Z",
    updatedAt: "2026-01-02T10:00:00Z",
    title: "segunda",
  },
];

function harnessWithSessions(): ReturnType<typeof createFakeHarness> {
  return { ...createFakeHarness(), listSessions: () => SESSIONS } as ReturnType<
    typeof createFakeHarness
  >;
}

function replyText(line: string, harness: Harness): string {
  const result = executeCommand(line, harness);
  if (result.kind !== "reply") throw new Error("esperava reply");
  return result.text;
}

describe("executeCommand", () => {
  test("/help lista comandos", () => {
    expect(replyText("/help", createFakeHarness())).toContain("/resume");
  });

  test("/exit pede saída", () => {
    expect(executeCommand("/exit", createFakeHarness()).kind).toBe("exit");
  });

  test("/new chama newSession", () => {
    const harness = createFakeHarness();
    executeCommand("/new", harness);
    expect(harness.calls).toEqual(["new"]);
  });

  test("/resume lista e retoma pelo número", () => {
    const harness = harnessWithSessions();
    expect(replyText("/resume", harness)).toContain("2. segunda");
    executeCommand("/resume 2", harness);
    expect(harness.calls).toEqual(["resume:b"]);
    expect(replyText("/resume 9", harness)).toContain("inválida");
  });

  test("/model mapeia opus para remote e rejeita o resto", () => {
    const harness = createFakeHarness();
    executeCommand("/model opus", harness);
    executeCommand("/model local", harness);
    expect(harness.calls).toEqual(["provider:remote", "provider:local"]);
    expect(replyText("/model xyz", harness)).toContain("Uso");
  });

  test("/status mostra modelo e workspace", () => {
    const text = replyText("/status", createFakeHarness());
    expect(text).toContain("/ws");
    expect(text).toContain("modelo-x");
  });

  test("/cost e /status mostram tokens por provedor e custo com 4 casas", () => {
    const harness = createFakeHarness();
    const bucket = {
      steps: 2,
      inputTokens: 10,
      outputTokens: 20,
      cacheWriteTokens: 3,
      cacheReadTokens: 4,
    };
    harness.setUsage({
      local: { ...bucket, costUsd: 0 },
      remote: { ...bucket, costUsd: 0.12345 },
    });
    const cost = replyText("/cost", harness);
    expect(cost).toContain("Claude Opus: 2 passos, 10 entrada, 20 saída");
    expect(cost).toContain("Custo total: US$ 0.1235");
    expect(replyText("/status", harness)).toContain("Custo da sessão: US$ 0.1235");
  });

  test("/agents lista agentes, origem e avisos", () => {
    const harness = createFakeHarness();
    expect(replyText("/agents", harness)).toContain("Nenhum agente");
    harness.agents.push({
      id: "explorer",
      name: "Explorador",
      description: "d",
      tools: ["read_file", "search_text"],
      model: "local",
      maxSteps: 10,
      validation: "none",
      escalation: "never",
      systemPrompt: "p",
      source: "builtin",
    });
    harness.agentWarnings.push("meu.md ignorado: id inválido");
    const text = replyText("/agents", harness);
    expect(text).toContain("explorer");
    expect(text).toContain("embutido");
    expect(text).toContain("read_file, search_text");
    expect(text).toContain("aviso: meu.md ignorado");
  });

  test("/permissions lista com padrão, altera e reseta", () => {
    const harness = createFakeHarness();
    expect(replyText("/permissions", harness)).toContain("write_file  write  ask (padrão)");
    expect(replyText("/permissions allow write_file", harness)).toContain("write_file: allow");
    expect(replyText("/permissions", harness)).toContain("write_file  write  allow");
    expect(replyText("/permissions reset", harness)).toContain("padrão");
    expect(harness.calls).toEqual(["permission:write_file:allow", "reset:*"]);
    expect(replyText("/permissions talvez x", harness)).toContain("Uso:");
  });

  test("comandos futuros, doctor, setup e desconhecido", () => {
    const harness = createFakeHarness();
    expect(replyText("/workspace", harness)).toBe("Disponível a partir da Fase 2.");
    expect(replyText("/doctor", harness)).toContain("sime doctor");
    expect(replyText("/setup", harness)).toContain("sime setup");
    expect(replyText("/xyz", harness)).toContain("/help");
  });
});

describe("comandos da Fase 2", () => {
  const STATS = {
    files: { code: 10, markdown: 2 },
    chunks: 40,
    symbols: 12,
    edges: 5,
    vectors: 0,
    isIndexing: true,
    hasVectorSupport: false,
  };
  const REFERENCE = {
    path: "src/a.ts",
    startLine: 1,
    endLine: 4,
    sources: ["fts"],
    isStale: true,
  } as const;

  test("/context mostra stats e as referências da última mensagem", () => {
    const harness = {
      ...createFakeHarness(),
      getContextStats: () => STATS,
      getLastContext: () => [REFERENCE],
    };
    const text = replyText("/context", harness);
    expect(text).toContain("code 10, markdown 2");
    expect(text).toContain("Trechos: 40");
    expect(text).toContain("indisponível");
    expect(text).toContain("Indexando agora: sim");
    expect(text).toContain("src/a.ts:1-4 [fts] desatualizado");
  });

  test("/context sem motor avisa e /context reindex dispara a reindexação", () => {
    const harness = createFakeHarness();
    expect(replyText("/context", harness)).toContain("não está ativo");
    expect(replyText("/context reindex", harness)).toContain("Reindexando");
    expect(harness.calls).toEqual(["reindex"]);
  });

  test("/compact chama o harness e não mostra resposta", () => {
    const harness = createFakeHarness();
    expect(executeCommand("/compact", harness).kind).toBe("silent");
    expect(harness.calls).toEqual(["compact"]);
  });

  test("/memory lista, e os subcomandos validam o id", () => {
    const record = {
      id: 3,
      scope: "workspace",
      workspace: "/ws",
      kind: "decision",
      status: "inferred",
      text: "usar bun",
      source: null,
      createdAt: "",
      updatedAt: "",
    } as const;
    const calls: string[] = [];
    const harness = {
      ...createFakeHarness(),
      listMemories: () => [record],
      setMemoryStatus: (id: number, status: string) => {
        calls.push(`${id}:${status}`);
        return record;
      },
      editMemory: (id: number, text: string) => {
        calls.push(`edit:${id}:${text}`);
        return record;
      },
      forgetMemory: (id: number) => {
        calls.push(`forget:${id}`);
        return true;
      },
      addMemory: (text: string, kind: string) => {
        calls.push(`add:${kind}:${text}`);
        return record;
      },
    };
    expect(replyText("/memory", harness)).toContain("#3 workspace/decision/inferred  usar bun");
    expect(replyText("/memory confirm 3", harness)).toContain("confirmada");
    expect(replyText("/memory edit 3 novo texto aqui", harness)).toContain("atualizada");
    expect(replyText("/memory forget 3", harness)).toContain("esquecida");
    expect(replyText("/memory add sempre bun", harness)).toContain("guardada");
    expect(calls).toEqual([
      "3:confirmed",
      "edit:3:novo texto aqui",
      "forget:3",
      "add:note:sempre bun",
    ]);
    expect(replyText("/memory forget x", harness)).toContain("Uso");
    expect(replyText("/memory edit 3", harness)).toContain("Uso");
  });
});
