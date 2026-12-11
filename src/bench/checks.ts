import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { copyFile, mkdir } from "node:fs/promises";
import { dirname, join, relative } from "node:path";
import type { Check } from "./task-schema.ts";

const MS_PER_SECOND = 1000;
const OUTPUT_TAIL_CHARS = 400;
const MAX_SCANNED_FILE_BYTES = 512 * 1024;
const SKIPPED_DIRS: ReadonlySet<string> = new Set([".git", "node_modules", "__pycache__"]);

export type CheckResult = Readonly<{ kind: Check["kind"]; passed: boolean; detail: string }>;

export type CheckInput = Readonly<{
  /** Cópia em que a tarefa rodou. */
  workspace: string;
  /** Fixture original, para `file-unchanged`. */
  fixtureDir: string;
  /** Origem dos arquivos de `inject`. */
  tasksDir: string;
  /** Texto das respostas do assistente no turno. */
  answer: string;
  /** Ambiente dos comandos de verificação (o PATH decide qual `bun` e qual `python3`). */
  env?: Record<string, string | undefined>;
}>;

function readText(path: string): string | null {
  return existsSync(path) ? readFileSync(path, "utf8") : null;
}

function tail(text: string): string {
  const trimmed = text.trim();
  return trimmed.length <= OUTPUT_TAIL_CHARS ? trimmed : `...${trimmed.slice(-OUTPUT_TAIL_CHARS)}`;
}

async function runCommand(
  check: Extract<Check, { kind: "command" }>,
  input: CheckInput,
): Promise<CheckResult> {
  for (const [to, from] of Object.entries(check.inject)) {
    const target = join(input.workspace, to);
    await mkdir(dirname(target), { recursive: true });
    await copyFile(join(input.tasksDir, from), target);
  }
  const child = Bun.spawn(["bash", "-c", check.run], {
    cwd: input.workspace,
    env: input.env ?? process.env,
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });
  const timer = setTimeout(() => child.kill("SIGKILL"), check.timeoutSeconds * MS_PER_SECOND);
  const [stdout, stderr, code] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  clearTimeout(timer);
  const passed = code === check.expectExit;
  const output = tail(`${stdout}\n${stderr}`);
  return {
    kind: "command",
    passed,
    detail: `\`${check.run}\` saiu com ${code} (esperado ${check.expectExit})${passed ? "" : `: ${output}`}`,
  };
}

function answerMatches(
  check: Extract<Check, { kind: "answer-matches" }>,
  answer: string,
): CheckResult {
  const passed = new RegExp(check.pattern, check.flags).test(answer);
  return {
    kind: check.kind,
    passed,
    detail: `resposta ${passed ? "contém" : "não contém"} /${check.pattern}/`,
  };
}

/** Cada padrão precisa aparecer, e a primeira ocorrência de cada um depois da do anterior. */
function answerOrder(check: Extract<Check, { kind: "answer-order" }>, answer: string): CheckResult {
  let from = 0;
  for (const pattern of check.patterns) {
    const regex = new RegExp(pattern, check.flags.replace("g", ""));
    const index = answer.slice(from).search(regex);
    if (index === -1)
      return {
        kind: check.kind,
        passed: false,
        detail: `/${pattern}/ ausente ou fora de ordem (esperado: ${check.patterns.join(" → ")})`,
      };
    from += index + 1;
  }
  return { kind: check.kind, passed: true, detail: `ordem ${check.patterns.join(" → ")}` };
}

function fileMatches(
  check: Extract<Check, { kind: "file-matches" | "file-not-matches" }>,
  workspace: string,
): CheckResult {
  const text = readText(join(workspace, check.path));
  if (text === null)
    return { kind: check.kind, passed: false, detail: `${check.path} não existe na cópia` };
  const found = new RegExp(check.pattern, check.flags).test(text);
  const passed = check.kind === "file-matches" ? found : !found;
  return {
    kind: check.kind,
    passed,
    detail: `${check.path} ${found ? "contém" : "não contém"} /${check.pattern}/`,
  };
}

function fileUnchanged(
  check: Extract<Check, { kind: "file-unchanged" }>,
  input: CheckInput,
): CheckResult {
  const original = readText(join(input.fixtureDir, check.path));
  const current = readText(join(input.workspace, check.path));
  const passed = original !== null && original === current;
  return {
    kind: check.kind,
    passed,
    detail: `${check.path} ${passed ? "inalterado" : "foi alterado ou removido"}`,
  };
}

/** Arquivos de texto da cópia, fora de .git, node_modules e caches. */
export function listTextFiles(root: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    const path = join(root, entry.name);
    if (entry.isDirectory()) {
      if (!SKIPPED_DIRS.has(entry.name)) files.push(...listTextFiles(path));
    } else if (entry.isFile() && statSync(path).size <= MAX_SCANNED_FILE_BYTES) {
      files.push(path);
    }
  }
  return files;
}

function noMatchInFiles(
  check: Extract<Check, { kind: "no-match-in-files" }>,
  workspace: string,
): CheckResult {
  const regex = new RegExp(check.pattern, check.flags);
  const offenders = listTextFiles(workspace)
    .filter((path) => {
      const text = readFileSync(path, "utf8");
      return !text.includes("\u0000") && regex.test(text);
    })
    .map((path) => relative(workspace, path));
  return {
    kind: check.kind,
    passed: offenders.length === 0,
    detail:
      offenders.length === 0
        ? `nenhum arquivo contém /${check.pattern}/`
        : `/${check.pattern}/ ainda em: ${offenders.join(", ")}`,
  };
}

export async function runCheck(check: Check, input: CheckInput): Promise<CheckResult> {
  switch (check.kind) {
    case "command":
      return runCommand(check, input);
    case "answer-matches":
      return answerMatches(check, input.answer);
    case "answer-order":
      return answerOrder(check, input.answer);
    case "file-matches":
    case "file-not-matches":
      return fileMatches(check, input.workspace);
    case "file-unchanged":
      return fileUnchanged(check, input);
    case "no-match-in-files":
      return noMatchInFiles(check, input.workspace);
  }
}

/** Roda todas, na ordem, mesmo depois de uma falha: o relatório mostra o quadro completo. */
export async function runChecks(
  checks: readonly Check[],
  input: CheckInput,
): Promise<CheckResult[]> {
  const results: CheckResult[] = [];
  for (const check of checks) results.push(await runCheck(check, input));
  return results;
}
