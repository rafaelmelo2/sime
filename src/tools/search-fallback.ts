import { type Dirent, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, join, relative } from "node:path";
import { isForbiddenPath } from "../permissions/path-guard.ts";
import { IGNORED_DIRECTORIES, MAX_SEARCH_FILE_BYTES } from "./limits.ts";

export type SearchMatch = Readonly<{ file: string; line: number; text: string }>;

export type SearchRequest = Readonly<{
  root: string;
  pattern: RegExp;
  glob: string | undefined;
  maxResults: number;
}>;

function* walkFiles(directory: string): Generator<string> {
  let entries: Dirent[];
  try {
    entries = readdirSync(directory, { withFileTypes: true });
  } catch {
    return; // pasta ilegível não deve derrubar a busca inteira
  }
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    const full = join(directory, entry.name);
    if (isForbiddenPath(full)) continue;
    if (entry.isDirectory() && !IGNORED_DIRECTORIES.has(entry.name)) yield* walkFiles(full);
    else if (entry.isFile()) yield full;
  }
}

/** Sem barra, o glob vale para o nome do arquivo em qualquer pasta, como no rg. */
function matchesGlob(globPattern: string | undefined, root: string, file: string): boolean {
  if (!globPattern) return true;
  const glob = new Bun.Glob(globPattern);
  return globPattern.includes("/") ? glob.match(relative(root, file)) : glob.match(basename(file));
}

function readSearchable(file: string): string | null {
  if (statSync(file).size > MAX_SEARCH_FILE_BYTES) return null;
  const content = readFileSync(file, "utf8");
  return content.includes("\0") ? null : content;
}

function matchesInFile(file: string, pattern: RegExp): SearchMatch[] {
  const content = readSearchable(file);
  if (content === null) return [];
  const found: SearchMatch[] = [];
  content.split("\n").forEach((text, index) => {
    if (pattern.test(text)) found.push({ file, line: index + 1, text });
  });
  return found;
}

export function searchWithJavaScript(request: SearchRequest): SearchMatch[] {
  const files = statSync(request.root).isFile() ? [request.root] : walkFiles(request.root);
  const results: SearchMatch[] = [];
  for (const file of files) {
    if (!matchesGlob(request.glob, request.root, file)) continue;
    results.push(...matchesInFile(file, request.pattern));
    if (results.length >= request.maxResults) break;
  }
  return results.slice(0, request.maxResults);
}
