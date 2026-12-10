import { describe, expect, test } from "bun:test";
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { resolveDecision } from "../../src/permissions/policy.ts";
import { openPolicyStore } from "../../src/permissions/policy-store.ts";

function tempFile(): string {
  return join(mkdtempSync(join(tmpdir(), "sime-policy-")), "config", "permissions.json");
}

describe("resolveDecision", () => {
  test("sem regra vale o padrão do risco", () => {
    expect(resolveDecision({}, "t", "read")).toBe("allow");
    expect(resolveDecision({}, "t", "internal")).toBe("allow");
    expect(resolveDecision({}, "t", "write")).toBe("ask");
    expect(resolveDecision({}, "t", "execute")).toBe("ask");
  });

  test("regra do workspace vence o padrão, inclusive deny em leitura e allow em execução", () => {
    expect(resolveDecision({ t: "deny" }, "t", "read")).toBe("deny");
    expect(resolveDecision({ t: "allow" }, "t", "execute")).toBe("allow");
    expect(resolveDecision({ outra: "deny" }, "t", "write")).toBe("ask");
  });
});

describe("openPolicyStore", () => {
  test("arquivo ausente dá política vazia; set e reset persistem por workspace", () => {
    const file = tempFile();
    const store = openPolicyStore(file);
    expect(store.forWorkspace("/a")).toEqual({});
    store.set("/a", "write_file", "allow");
    store.set("/a", "run_command", "deny");
    store.set("/b", "write_file", "ask");
    expect(openPolicyStore(file).forWorkspace("/a")).toEqual({
      write_file: "allow",
      run_command: "deny",
    });
    store.reset("/a", "run_command");
    expect(store.forWorkspace("/a")).toEqual({ write_file: "allow" });
    store.reset("/a");
    expect(store.forWorkspace("/a")).toEqual({});
    expect(store.forWorkspace("/b")).toEqual({ write_file: "ask" });
  });

  test("grava com version 1 e sem arquivo tmp sobrando", () => {
    const file = tempFile();
    openPolicyStore(file).set("/a", "t", "allow");
    expect(JSON.parse(readFileSync(file, "utf8")).version).toBe(1);
    expect(readdirSync(join(file, ".."))).toEqual(["permissions.json"]);
  });

  test("arquivo inválido falha com mensagem clara em vez de virar política vazia", () => {
    const file = tempFile();
    openPolicyStore(file).set("/a", "t", "allow");
    writeFileSync(file, JSON.stringify({ version: 1, workspaces: { "/a": { t: "talvez" } } }));
    expect(() => openPolicyStore(file).forWorkspace("/a")).toThrow(
      "Arquivo de permissões inválido",
    );
  });
});
