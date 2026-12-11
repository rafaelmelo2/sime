import { cpSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { basename, join } from "node:path";

export type TaskWorkspace = Readonly<{ path: string; remove: () => void }>;

const GIT_IDENTITY = {
  GIT_AUTHOR_NAME: "sime-bench",
  GIT_AUTHOR_EMAIL: "bench@localhost",
  GIT_COMMITTER_NAME: "sime-bench",
  GIT_COMMITTER_EMAIL: "bench@localhost",
};

/**
 * Repositório próprio na cópia: o `git` que o modelo ou a validação rodarem enxerga só o
 * fixture, nunca o repositório em volta. Sem git instalado, a cópia segue sem repositório.
 */
function initGit(path: string): void {
  if (!Bun.which("git")) return;
  const env = { ...process.env, ...GIT_IDENTITY };
  for (const args of [
    ["init", "-q"],
    ["add", "."],
    ["commit", "-q", "-m", "fixture"],
  ]) {
    const result = Bun.spawnSync(["git", ...args], { cwd: path, env, stdout: "ignore" });
    if (result.exitCode !== 0)
      throw new Error(`git ${args.join(" ")} falhou na cópia ${path}: ${result.stderr.toString()}`);
  }
}

/**
 * Cópia descartável do fixture em `baseDir`; `remove` apaga a pasta inteira. A cópia tem o nome
 * do fixture: a visão do projeto no prompt usa o nome da pasta, e um nome por tentativa mudaria o
 * prefixo a cada tarefa e impediria restaurar o prefixo aquecido (ADR 0010).
 */
export function createTaskWorkspace(
  fixtureDir: string,
  baseDir: string,
  label: string,
): TaskWorkspace {
  const holder = realpathSync(mkdtempSync(join(baseDir, `${label}-`)));
  const path = join(holder, basename(fixtureDir));
  cpSync(fixtureDir, path, { recursive: true });
  initGit(path);
  return { path, remove: () => rmSync(holder, { recursive: true, force: true }) };
}
