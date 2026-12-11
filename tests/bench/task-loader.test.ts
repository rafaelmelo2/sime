import { describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { loadTasks, matchesFilter, parseTaskFile } from "../../src/bench/task-loader.ts";
import { DEFAULT_TASK_TIMEOUT_SECONDS } from "../../src/bench/task-schema.ts";
import { makeWorkspace } from "../helpers.ts";

const MINIMAL = `
id: demo-task
category: code-question
fixture: demo
prompt: Onde fica X?
checks:
  - kind: answer-matches
    pattern: x\\.ts
`;

function makeSource(files: Record<string, string>) {
  const root = makeWorkspace();
  const tasksDir = join(root, "tasks");
  const fixturesDir = join(root, "fixtures");
  mkdirSync(tasksDir);
  mkdirSync(join(fixturesDir, "demo"), { recursive: true });
  for (const [name, text] of Object.entries(files)) writeFileSync(join(tasksDir, name), text);
  return { tasksDir, fixturesDir };
}

describe("parseTaskFile", () => {
  test("aplica os padrões do schema", () => {
    const task = parseTaskFile("demo.yaml", MINIMAL);
    expect(task.timeoutSeconds).toBe(DEFAULT_TASK_TIMEOUT_SECONDS);
    expect(task.checks[0]).toEqual({ kind: "answer-matches", pattern: "x\\.ts", flags: "i" });
  });

  test("erro diz o arquivo e o campo", () => {
    expect(() => parseTaskFile("ruim.yaml", MINIMAL.replace("code-question", "outra"))).toThrow(
      /ruim\.yaml: category/,
    );
  });

  test("recusa regex inválida e caminho que sai da cópia", () => {
    expect(() => parseTaskFile("a.yaml", MINIMAL.replace("x\\.ts", "(abc"))).toThrow(
      /expressão regular inválida/,
    );
    const escaping = `${MINIMAL}  - kind: file-unchanged\n    path: ../fora.ts\n`;
    expect(() => parseTaskFile("b.yaml", escaping)).toThrow(/relativo e sem/);
  });

  test("YAML quebrado vira erro legível", () => {
    expect(() => parseTaskFile("c.yaml", "id: [")).toThrow(/c\.yaml: YAML inválido/);
  });
});

describe("loadTasks", () => {
  test("filtra por id ou categoria e ordena", () => {
    const source = makeSource({
      "b.yaml": MINIMAL.replace("demo-task", "b-task"),
      "a.yaml": MINIMAL.replace("demo-task", "a-task").replace("code-question", "table"),
    });
    expect(loadTasks(source).map((task) => task.id)).toEqual(["a-task", "b-task"]);
    expect(loadTasks(source, "table").map((task) => task.id)).toEqual(["a-task"]);
    expect(() => loadTasks(source, "nada")).toThrow(/Nenhuma tarefa corresponde/);
  });

  test("id repetido, fixture ausente e arquivo injetado ausente são erro", () => {
    expect(() => loadTasks(makeSource({ "a.yaml": MINIMAL, "b.yaml": MINIMAL }))).toThrow(
      /repetido/,
    );
    expect(() => loadTasks(makeSource({ "a.yaml": MINIMAL.replace("demo\n", "sumiu\n") }))).toThrow(
      /fixture "sumiu" não existe/,
    );
    const inject = `${MINIMAL}  - kind: command\n    run: "true"\n    inject:\n      t.ts: hidden/t.ts\n`;
    expect(() => loadTasks(makeSource({ "a.yaml": inject }))).toThrow(/injetado "hidden\/t.ts"/);
  });

  test("matchesFilter aceita vários termos", () => {
    const task = parseTaskFile("x.yaml", MINIMAL);
    expect(matchesFilter(task, " table , demo ")).toBe(true);
    expect(matchesFilter(task, "py-")).toBe(false);
    expect(matchesFilter(task, undefined)).toBe(true);
  });

  test("as tarefas versionadas em bench/ são válidas", () => {
    const bench = resolve(import.meta.dir, "../../bench");
    const tasks = loadTasks({
      tasksDir: join(bench, "tasks"),
      fixturesDir: join(bench, "fixtures"),
    });
    expect(tasks.length).toBeGreaterThanOrEqual(10);
    expect(new Set(tasks.map((task) => task.category)).size).toBeGreaterThanOrEqual(6);
  });
});
