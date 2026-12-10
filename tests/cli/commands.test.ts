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

  test("comandos futuros, doctor, setup e desconhecido", () => {
    const harness = createFakeHarness();
    expect(replyText("/agents", harness)).toBe("Disponível a partir da Fase 3.");
    expect(replyText("/context", harness)).toBe("Disponível a partir da Fase 2.");
    expect(replyText("/doctor", harness)).toContain("sime doctor");
    expect(replyText("/setup", harness)).toContain("sime setup");
    expect(replyText("/xyz", harness)).toContain("/help");
  });
});
