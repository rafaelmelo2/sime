import { join } from "node:path";

export const MAX_DIFF_CHARS = 12_000;
/** Arquivo novo maior que isso entra só pelo nome: o avaliador precisa ver que existe, não tudo. */
const MAX_UNTRACKED_FILE_CHARS = 4000;

async function runGit(workspaceRoot: string, args: readonly string[]): Promise<string | null> {
  const process = Bun.spawn(["git", "-C", workspaceRoot, ...args], {
    stdin: "ignore",
    stdout: "pipe",
    stderr: "ignore",
  });
  const text = await new Response(process.stdout).text();
  return (await process.exited) === 0 ? text : null;
}

async function describeUntrackedFile(workspaceRoot: string, path: string): Promise<string> {
  const file = Bun.file(join(workspaceRoot, path));
  if (file.size > MAX_UNTRACKED_FILE_CHARS) return `+++ novo arquivo: ${path} (${file.size} bytes)`;
  return `+++ novo arquivo: ${path}\n${await file.text()}`;
}

/** `git diff` não mostra arquivo não rastreado; tarefa que cria arquivo precisa aparecer. */
async function collectUntracked(workspaceRoot: string): Promise<string> {
  const listing = await runGit(workspaceRoot, ["ls-files", "--others", "--exclude-standard", "-z"]);
  const paths = (listing ?? "").split("\0").filter((path) => path !== "");
  const parts = await Promise.all(paths.map((path) => describeUntrackedFile(workspaceRoot, path)));
  return parts.join("\n");
}

/** Leitura interna do harness (não é ferramenta do modelo). Fora de git, devolve "". */
export async function collectDiff(workspaceRoot: string): Promise<string> {
  try {
    const stat = await runGit(workspaceRoot, ["diff", "--stat"]);
    if (stat === null) return "";
    const full = (await runGit(workspaceRoot, ["diff"])) ?? "";
    const untracked = await collectUntracked(workspaceRoot);
    const text = `${stat}\n${full}\n${untracked}`.trim();
    return text.length <= MAX_DIFF_CHARS
      ? text
      : `${text.slice(0, MAX_DIFF_CHARS)}\n[diff cortado]`;
  } catch {
    return "";
  }
}
