import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

type PackageManager = "bun" | "pnpm" | "yarn" | "npm";

function has(root: string, file: string): boolean {
  return existsSync(join(root, file));
}

/** O gerenciador é o do projeto do usuário, lido do lockfile. */
function detectPackageManager(root: string): PackageManager {
  if (has(root, "bun.lock") || has(root, "bun.lockb")) return "bun";
  if (has(root, "pnpm-lock.yaml")) return "pnpm";
  if (has(root, "yarn.lock")) return "yarn";
  return "npm";
}

function readScripts(root: string): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
    const scripts = (parsed as { scripts?: unknown }).scripts;
    return typeof scripts === "object" && scripts !== null
      ? (scripts as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

function detectNodeCommand(root: string): string | null {
  if (!has(root, "package.json")) return null;
  const scripts = readScripts(root);
  const script = ["check", "test"].find((name) => typeof scripts[name] === "string");
  if (!script) return null;
  const manager = detectPackageManager(root);
  return manager === "yarn" ? `yarn ${script}` : `${manager} run ${script}`;
}

/** Comando que verifica o projeto, ou null se nenhum for reconhecido. */
export function detectCheckCommand(workspaceRoot: string): string | null {
  const node = detectNodeCommand(workspaceRoot);
  if (node) return node;
  if (has(workspaceRoot, "pyproject.toml"))
    return has(workspaceRoot, "uv.lock") ? "uv run pytest" : "pytest";
  if (has(workspaceRoot, "Cargo.toml")) return "cargo test";
  if (has(workspaceRoot, "go.mod")) return "go test ./...";
  return null;
}
