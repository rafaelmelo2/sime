import { lstat, readdir } from "node:fs/promises";
import { extname, join } from "node:path";
import { isEnvFile } from "../permissions/path-guard.ts";
import { languageForPath } from "./languages.ts";
import type { DiscoveredFile, FileKind } from "./types.ts";

export const MAX_TEXT_FILE_BYTES = 1024 * 1024;
export const MAX_PDF_BYTES = 32 * 1024 * 1024;
export const MAX_DOCX_BYTES = 32 * 1024 * 1024;
export const IGNORED_DIRECTORIES: ReadonlySet<string> = new Set([
  "node_modules",
  ".git",
  "dist",
  "build",
  "out",
  "target",
  ".venv",
  "venv",
  "__pycache__",
  ".next",
  "coverage",
  ".cache",
]);

const MARKDOWN_EXTENSIONS: ReadonlySet<string> = new Set([".md", ".markdown", ".mdx"]);
const STAT_BATCH_SIZE = 64;
/** Documentos binários são comprimidos: o limite de tamanho deles é maior que o de texto. */
const BINARY_LIMITS: Partial<Record<FileKind, number>> = {
  pdf: MAX_PDF_BYTES,
  docx: MAX_DOCX_BYTES,
};

type Classification = Readonly<{ kind: FileKind; language?: string }>;

function classify(path: string): Classification | undefined {
  const extension = extname(path).toLowerCase();
  if (MARKDOWN_EXTENSIONS.has(extension)) return { kind: "markdown" };
  if (extension === ".pdf") return { kind: "pdf" };
  if (extension === ".docx") return { kind: "docx" };
  const language = languageForPath(path);
  return language ? { kind: "code", language: language.id } : undefined;
}

async function describeFile(root: string, path: string): Promise<DiscoveredFile | undefined> {
  const classification = classify(path);
  if (!classification || isEnvFile(path)) return undefined;
  // lstat: link simbólico pode apontar para fora do workspace, então nunca é seguido.
  const stats = await lstat(join(root, path)).catch(() => undefined);
  if (!stats?.isFile()) return undefined;
  const limit = BINARY_LIMITS[classification.kind] ?? MAX_TEXT_FILE_BYTES;
  if (stats.size > limit) return undefined;
  return { path, ...classification, sizeBytes: stats.size, mtimeMs: stats.mtimeMs };
}

async function listWithGit(root: string): Promise<string[] | undefined> {
  try {
    const process = Bun.spawn(
      ["git", "-C", root, "ls-files", "-z", "--cached", "--others", "--exclude-standard"],
      { stdout: "pipe", stderr: "ignore" },
    );
    const [output, exitCode] = await Promise.all([
      new Response(process.stdout).text(),
      process.exited,
    ]);
    if (exitCode !== 0) return undefined;
    return output.split("\0").filter((path) => path !== "");
  } catch {
    // git ausente do PATH: o chamador cai na caminhada recursiva.
    return undefined;
  }
}

async function walk(root: string, relativeDirectory: string): Promise<string[]> {
  const entries = await readdir(join(root, relativeDirectory), { withFileTypes: true });
  const nested = await Promise.all(
    entries.map(async (entry) => {
      const path = relativeDirectory ? `${relativeDirectory}/${entry.name}` : entry.name;
      if (entry.isSymbolicLink()) return [];
      if (entry.isDirectory()) {
        return IGNORED_DIRECTORIES.has(entry.name) ? [] : walk(root, path);
      }
      return entry.isFile() ? [path] : [];
    }),
  );
  return nested.flat();
}

async function describeAll(root: string, paths: readonly string[]): Promise<DiscoveredFile[]> {
  const files: DiscoveredFile[] = [];
  for (let start = 0; start < paths.length; start += STAT_BATCH_SIZE) {
    const batch = paths.slice(start, start + STAT_BATCH_SIZE);
    const described = await Promise.all(batch.map((path) => describeFile(root, path)));
    files.push(...described.filter((file): file is DiscoveredFile => file !== undefined));
  }
  return files;
}

/** Arquivos indexáveis do workspace, com caminho relativo e `/` como separador. */
export async function discoverFiles(root: string): Promise<DiscoveredFile[]> {
  const paths = (await listWithGit(root)) ?? (await walk(root, ""));
  const files = await describeAll(root, [...new Set(paths)]);
  return files.sort((a, b) => a.path.localeCompare(b.path));
}
