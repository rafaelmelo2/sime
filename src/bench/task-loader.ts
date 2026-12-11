import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { type BenchTask, BenchTaskSchema } from "./task-schema.ts";

const TASK_FILE = /\.ya?ml$/;

export type TaskSource = Readonly<{
  /** Pasta com os `*.yaml` das tarefas (e os arquivos que elas injetam). */
  tasksDir: string;
  /** Pasta com um subdiretório por fixture. */
  fixturesDir: string;
}>;

/** Tarefa lida do disco, com o arquivo de origem para mensagens de erro. */
export type LoadedTask = BenchTask & Readonly<{ file: string }>;

function describeIssues(error: { issues: readonly { path: PropertyKey[]; message: string }[] }) {
  return error.issues
    .map((issue) => `${issue.path.map(String).join(".") || "(raiz)"}: ${issue.message}`)
    .join("; ");
}

/** Lê e valida um arquivo de tarefa; o erro diz o arquivo, o campo e o que se esperava. */
export function parseTaskFile(file: string, text: string): LoadedTask {
  let raw: unknown;
  try {
    raw = Bun.YAML.parse(text);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(`Tarefa ${file}: YAML inválido (${reason}).`);
  }
  const parsed = BenchTaskSchema.safeParse(raw);
  if (!parsed.success) throw new Error(`Tarefa ${file}: ${describeIssues(parsed.error)}.`);
  return { ...parsed.data, file };
}

function assertReferencesExist(task: LoadedTask, source: TaskSource): void {
  const fixture = join(source.fixturesDir, task.fixture);
  if (!existsSync(fixture) || !statSync(fixture).isDirectory())
    throw new Error(`Tarefa ${task.file}: fixture "${task.fixture}" não existe em ${fixture}.`);
  for (const check of task.checks) {
    if (check.kind !== "command") continue;
    for (const from of Object.values(check.inject)) {
      if (!existsSync(join(source.tasksDir, from)))
        throw new Error(`Tarefa ${task.file}: arquivo injetado "${from}" não existe.`);
    }
  }
}

/**
 * Filtro do `--tasks`: termos separados por vírgula; a tarefa entra se o id ou a categoria
 * contém algum deles. Vazio ou ausente = todas.
 */
export function matchesFilter(task: BenchTask, filter: string | undefined): boolean {
  const terms = (filter ?? "")
    .split(",")
    .map((term) => term.trim().toLowerCase())
    .filter((term) => term !== "");
  if (terms.length === 0) return true;
  return terms.some((term) => task.id.includes(term) || task.category.includes(term));
}

/** Carrega as tarefas em ordem de id; ids repetidos e referências quebradas são erro. */
export function loadTasks(source: TaskSource, filter?: string): readonly LoadedTask[] {
  if (!existsSync(source.tasksDir))
    throw new Error(`Pasta de tarefas não encontrada: ${source.tasksDir}.`);
  const files = readdirSync(source.tasksDir)
    .filter((name) => TASK_FILE.test(name))
    .sort();
  const seen = new Set<string>();
  const tasks: LoadedTask[] = [];
  for (const name of files) {
    const file = join(source.tasksDir, name);
    const task = parseTaskFile(file, readFileSync(file, "utf8"));
    if (seen.has(task.id)) throw new Error(`Tarefa ${file}: id "${task.id}" repetido.`);
    seen.add(task.id);
    assertReferencesExist(task, source);
    tasks.push(task);
  }
  const selected = tasks.filter((task) => matchesFilter(task, filter));
  if (selected.length === 0)
    throw new Error(
      `Nenhuma tarefa corresponde ao filtro "${filter ?? ""}"; há ${tasks.length} em ${source.tasksDir}.`,
    );
  return selected.sort((a, b) => a.id.localeCompare(b.id));
}
