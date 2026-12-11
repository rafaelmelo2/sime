import { describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { BenchProbe } from "../../src/bench/runner.ts";
import { runBench } from "../../src/bench/runner.ts";
import type { BenchEnvironment, BenchStrategy } from "../../src/bench/strategies.ts";
import { parseTaskFile } from "../../src/bench/task-loader.ts";
import { createHarness } from "../../src/harness/create-harness.ts";
import type { ModelProvider, ProviderStreamEvent } from "../../src/providers/types.ts";
import { createSqliteSessionStore } from "../../src/sessions/sqlite-store.ts";
import { createDefaultToolRegistry } from "../../src/tools/index.ts";
import { makeWorkspace } from "../helpers.ts";

const USAGE = { inputTokens: 50, outputTokens: 5, cacheWriteTokens: 0, cacheReadTokens: 0 };

/** Primeiro passo chama `run_command` com o comando dado; o segundo responde em texto. */
function scriptedProvider(command: string, reply: string): ModelProvider {
  let step = 0;
  return {
    id: "local:fake",
    kind: "local",
    maxOutputTokens: 1000,
    streamChat: async function* (): AsyncGenerator<ProviderStreamEvent> {
      step++;
      if (step === 1) {
        yield { kind: "tool_call", call: { id: "c1", name: "run_command", input: { command } } };
        yield { kind: "done", stopReason: "tool_use", usage: USAGE };
        return;
      }
      yield { kind: "text", text: reply };
      yield { kind: "done", stopReason: "end_turn", usage: USAGE };
    },
  };
}

function fakeStrategy(root: string, command: string, reply: string): BenchStrategy {
  return {
    name: "fake",
    description: "provedor roteirizado",
    createHarness: async (_env, workspace) => {
      const store = createSqliteSessionStore(join(root, `${crypto.randomUUID()}.db`));
      const harness = createHarness({
        workspace,
        sessionStore: store,
        providers: { local: scriptedProvider(command, reply) },
        registry: createDefaultToolRegistry(),
        systemPrompt: "BASE",
        readRoots: [],
      });
      return { harness, close: async () => store.close() };
    },
  };
}

const TASK = `
id: demo
category: add-feature
fixture: demo
prompt: crie done.txt
checks:
  - kind: answer-matches
    pattern: pronto
  - kind: file-matches
    path: done.txt
    pattern: ^ok$
`;

function setup() {
  const root = makeWorkspace();
  const source = { tasksDir: join(root, "tasks"), fixturesDir: join(root, "fixtures") };
  mkdirSync(join(source.fixturesDir, "demo"), { recursive: true });
  writeFileSync(join(source.fixturesDir, "demo", "README.md"), "demo\n");
  mkdirSync(join(root, "work"));
  const probe: BenchProbe = {
    takeTimings: () => [{ promptN: 10, cacheN: 90, predictedN: 5, promptMs: 1, predictedMs: 1 }],
    takeRemoteAttempts: () => [],
  };
  return { root, source, probe };
}

async function runWith(command: string) {
  const { root, source, probe } = setup();
  return runBench({
    env: {} as BenchEnvironment,
    strategy: fakeStrategy(root, command, "Pronto."),
    tasks: [{ ...parseTaskFile("demo.yaml", TASK) }],
    repeat: 2,
    source,
    workDir: join(root, "work"),
    checkEnv: process.env,
    probe,
    log: () => {},
  });
}

describe("runBench", () => {
  test("aprova comando dentro da cópia, verifica e mede cada repetição", async () => {
    const outcome = await runWith("echo ok > done.txt");
    expect(outcome.aborted).toBeNull();
    expect(outcome.runs.map((run) => [run.attempt, run.success])).toEqual([
      [1, true],
      [2, true],
    ]);
    const [first] = outcome.runs;
    expect(first?.metrics).toMatchObject({ steps: 2, toolCalls: 1, approvalsGranted: 1 });
    expect(first?.metrics.llama.cacheN).toBe(90);
    expect(first?.answer).toBe("Pronto.");
  });

  test("comando que sai da cópia é negado e a tarefa reprova pela verificação", async () => {
    const outcome = await runWith("echo ok > /tmp/fora.txt");
    const [first] = outcome.runs;
    expect(first?.success).toBe(false);
    expect(first?.deniedApprovals[0]).toContain("fora da cópia");
    expect(first?.failure).toContain("done.txt não existe");
  });
});
