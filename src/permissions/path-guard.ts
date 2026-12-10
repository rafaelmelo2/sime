import { existsSync, realpathSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import { resolveSimePaths } from "../config/paths.ts";
import type { ToolContext } from "../tools/types.ts";

type RootsContext = Pick<ToolContext, "workspaceRoot" | "readRoots">;

/** Caminho real quando existe; senão o ancestral existente mais próximo mais o resto (escrita de arquivo novo). */
export function resolveRealPath(path: string): string {
  const absolute = resolve(path);
  if (existsSync(absolute)) return realpathSync(absolute);
  const parent = dirname(absolute);
  if (parent === absolute) return absolute;
  return join(resolveRealPath(parent), basename(absolute));
}

export function isInsideRoot(root: string, target: string): boolean {
  const distance = relative(resolveRealPath(root), target);
  return distance === "" || (!distance.startsWith("..") && !isAbsolute(distance));
}

export function isEnvFile(path: string): boolean {
  return basename(path).startsWith(".env");
}

/** A pasta de config guarda a credencial: nenhuma ferramenta a enxerga. */
export function isForbiddenPath(absolutePath: string): boolean {
  const configRoot = resolveSimePaths().config;
  return isEnvFile(absolutePath) || isInsideRoot(configRoot, resolveRealPath(absolutePath));
}

function describeRoots(roots: readonly string[]): string {
  return roots.join(", ");
}

function assertNotConfigDir(rawPath: string, realPath: string): void {
  const configRoot = resolveSimePaths().config;
  if (!isInsideRoot(configRoot, realPath)) return;
  throw new Error(
    `Acesso negado a "${rawPath}": a pasta de configuração do sime (${configRoot}) guarda credenciais e é sempre bloqueada.`,
  );
}

function resolveInside(rawPath: string, roots: readonly string[], base: string): string {
  const realPath = resolveRealPath(resolve(base, rawPath));
  assertNotConfigDir(rawPath, realPath);
  if (roots.some((root) => isInsideRoot(root, realPath))) return realPath;
  throw new Error(
    `Caminho fora das raízes permitidas: recebi "${rawPath}" (${realPath}); permitido: ${describeRoots(roots)}.`,
  );
}

/** Leitura: dentro do workspace ou de readRoots. Não trata `.env`; use `authorizeRead`. */
export function resolveReadablePath(rawPath: string, context: RootsContext): string {
  const roots = [context.workspaceRoot, ...context.readRoots];
  return resolveInside(rawPath, roots, context.workspaceRoot);
}

/** Escrita: só dentro do workspace, e nunca em `.env*`. */
export function resolveWritablePath(rawPath: string, context: RootsContext): string {
  const realPath = resolveInside(rawPath, [context.workspaceRoot], context.workspaceRoot);
  if (isEnvFile(realPath)) {
    throw new Error(
      `Escrita em arquivo .env bloqueada: recebi "${rawPath}"; peça ao usuário para editar.`,
    );
  }
  return realPath;
}

/** Leitura de `.env*` exige aprovação explícita do usuário. */
export async function authorizeRead(rawPath: string, context: ToolContext): Promise<string> {
  const realPath = resolveReadablePath(rawPath, context);
  if (!isEnvFile(realPath)) return realPath;
  const approved = await context.requestApproval({
    tool: "read_file",
    summary: `Ler arquivo de segredos: ${realPath}`,
  });
  if (!approved) throw new Error(`Leitura de "${rawPath}" negada pelo usuário (arquivo .env).`);
  return realPath;
}
