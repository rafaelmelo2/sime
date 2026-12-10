import { type Dirent, readdirSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { isForbiddenPath, resolveReadablePath } from "../permissions/path-guard.ts";
import {
  DEFAULT_LIST_DEPTH,
  IGNORED_DIRECTORIES,
  MAX_LIST_DEPTH,
  MAX_LIST_ENTRIES,
} from "./limits.ts";
import { defineTool } from "./registry.ts";

const InputSchema = z.object({
  path: z.string().min(1).describe("Pasta, relativa ao workspace ou absoluta"),
  depth: z.number().int().min(1).max(MAX_LIST_DEPTH).optional().describe("Níveis de subpastas"),
});

function isListable(directory: string, entry: Dirent): boolean {
  if (entry.isDirectory() && IGNORED_DIRECTORIES.has(entry.name)) return false;
  return !isForbiddenPath(join(directory, entry.name));
}

function sortedEntries(directory: string): Dirent[] {
  return readdirSync(directory, { withFileTypes: true })
    .filter((entry) => isListable(directory, entry))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** Percorre em profundidade e para ao atingir o limite de entradas. */
export function collectTree(
  root: string,
  depth: number,
): { lines: string[]; isTruncated: boolean } {
  const lines: string[] = [];
  const visit = (directory: string, level: number): boolean => {
    for (const entry of sortedEntries(directory)) {
      if (lines.length >= MAX_LIST_ENTRIES) return true;
      lines.push(`${"  ".repeat(level)}${entry.name}${entry.isDirectory() ? "/" : ""}`);
      if (
        entry.isDirectory() &&
        level + 1 < depth &&
        visit(join(directory, entry.name), level + 1)
      ) {
        return true;
      }
    }
    return false;
  };
  return { lines, isTruncated: visit(root, 0) };
}

export const listDirTool = defineTool({
  name: "list_dir",
  description: "Lista arquivos e pastas (pastas terminam em /). Ignora .git e node_modules.",
  risk: "read",
  inputSchema: InputSchema,
  describeCall: (input) => `Listar ${input.path}`,
  run: async (input, context) => {
    const root = resolveReadablePath(input.path, context);
    const tree = collectTree(root, input.depth ?? DEFAULT_LIST_DEPTH);
    if (tree.lines.length === 0) return { ok: true, output: "(pasta vazia)" };
    const notice = tree.isTruncated
      ? `\n[cortado em ${MAX_LIST_ENTRIES} entradas; liste uma subpasta]`
      : "";
    return { ok: true, output: tree.lines.join("\n") + notice };
  },
});
