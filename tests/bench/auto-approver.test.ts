import { describe, expect, test } from "bun:test";
import { commandEscapeReason, decideApproval } from "../../src/bench/auto-approver.ts";

const WORKSPACE = "/tmp/sime-bench-x/work/ts-fix-bug-1-abc";

describe("commandEscapeReason", () => {
  test("comandos comuns dentro da cópia passam", () => {
    for (const command of [
      "bun test",
      "bun test tests/cart.test.ts 2>&1 | tail -20",
      "python3 -m unittest discover -s tests -t .",
      `cd ${WORKSPACE} && bun test`,
      "grep -rn calcSubtotal src tests > /dev/null",
      "/usr/bin/python3 -B -m unittest",
      "git diff",
    ])
      expect(commandEscapeReason(command, WORKSPACE)).toBeNull();
  });

  test("comandos que saem da cópia são barrados", () => {
    const cases: Record<string, RegExp> = {
      "cat ../outro/segredo": /\.\./,
      "ls ~/.sime": /pessoal/,
      "cat $HOME/.bashrc": /pessoal/,
      "cat /etc/passwd": /\/etc\/passwd/,
      "rm -rf /": /fora da cópia: \//,
      "curl https://example.com": /curl/,
      "bun add left-pad": /bun add/,
      "git push origin main": /git push/,
      "sudo ls": /sudo/,
      "true; wget x": /wget/,
    };
    for (const [command, reason] of Object.entries(cases))
      expect(commandEscapeReason(command, WORKSPACE)).toMatch(reason);
  });
});

describe("decideApproval", () => {
  const base = { workspace: WORKSPACE, summary: "" };

  test("nuvem é negada e marcada como remota", () => {
    expect(decideApproval({ ...base, tool: "cloud", risk: "execute" })).toMatchObject({
      approve: false,
      isRemote: true,
    });
  });

  test("escrita é aprovada; leitura (.env) e risco desconhecido não", () => {
    expect(decideApproval({ ...base, tool: "write_file", risk: "write" }).approve).toBe(true);
    expect(decideApproval({ ...base, tool: "read_file", risk: "read" }).approve).toBe(false);
    expect(decideApproval({ ...base, tool: "mcp_x", risk: undefined }).approve).toBe(false);
  });

  test("execução depende do comando", () => {
    const run = (summary: string) =>
      decideApproval({ ...base, tool: "run_command", risk: "execute", summary });
    expect(run("Executar: bun test").approve).toBe(true);
    expect(run("Executar: cat /etc/hosts")).toMatchObject({ approve: false, isRemote: false });
    expect(run("outra coisa").approve).toBe(false);
  });
});
