import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createCodeParser } from "../../src/context/code-parser.ts";
import { discoverFiles, MAX_TEXT_FILE_BYTES } from "../../src/context/discovery.ts";
import { extractFile } from "../../src/context/extract-file.ts";
import type { FileKind } from "../../src/context/types.ts";
import { makeWorkspace } from "../helpers.ts";

const roots: string[] = [];

function makeRoot(): string {
  const root = makeWorkspace();
  roots.push(root);
  return root;
}

function write(root: string, path: string, content: string | Uint8Array = "x") {
  const full = join(root, path);
  mkdirSync(join(full, ".."), { recursive: true });
  writeFileSync(full, content);
}

function populate(root: string) {
  write(root, "src/app.ts", "export const a = 1;");
  write(root, "docs/guide.md", "# Guia");
  write(root, "docs/manual.pdf", "%PDF");
  write(root, "script.sh", "echo hi");
  write(root, "notes.txt", "ignorado");
  write(root, ".env", "SEGREDO=1");
  write(root, ".env.local", "SEGREDO=2");
  write(root, "node_modules/lib/index.js", "x");
  write(root, "big.ts", "a".repeat(MAX_TEXT_FILE_BYTES + 1));
  symlinkSync(join(root, "src/app.ts"), join(root, "link.ts"));
}

const EXPECTED: readonly { path: string; kind: FileKind; language?: string }[] = [
  { path: "docs/guide.md", kind: "markdown" },
  { path: "docs/manual.pdf", kind: "pdf" },
  { path: "script.sh", kind: "code", language: "bash" },
  { path: "src/app.ts", kind: "code", language: "typescript" },
];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

async function git(root: string, ...args: string[]) {
  const proc = Bun.spawn(["git", "-C", root, ...args], { stdout: "ignore", stderr: "ignore" });
  await proc.exited;
}

describe("discoverFiles", () => {
  test("fora de git: caminha ignorando pastas, .env, links e arquivos grandes", async () => {
    const root = makeRoot();
    populate(root);
    const files = await discoverFiles(root);
    expect(files.map(({ path, kind, language }) => ({ path, kind, language }))).toEqual(
      EXPECTED.map((entry) => ({ language: undefined, ...entry })),
    );
    expect(files[0]?.sizeBytes).toBeGreaterThan(0);
  });

  test("em git: respeita .gitignore, inclui não rastreados e ignora apagados", async () => {
    const root = makeRoot();
    populate(root);
    write(root, ".gitignore", "ignored.ts\nnode_modules/\n");
    write(root, "ignored.ts", "x");
    write(root, "gone.ts", "x");
    await git(root, "init", "-q");
    await git(root, "add", "src/app.ts", "gone.ts");
    rmSync(join(root, "gone.ts"));
    const files = await discoverFiles(root);
    expect(files.map((file) => file.path)).toEqual(EXPECTED.map((entry) => entry.path));
  });
});

describe("extractFile", () => {
  test("despacha por tipo e usa janelas para linguagem sem consultas", async () => {
    const root = makeRoot();
    write(root, "run.sh", "echo 1\necho 2");
    write(root, "a.ts", "function f() { g(); }");
    write(root, "n.md", "# T\ntexto");
    const parser = createCodeParser();
    const byPath = new Map((await discoverFiles(root)).map((file) => [file.path, file]));
    const run = async (path: string) =>
      extractFile(byPath.get(path) as never, join(root, path), parser);
    expect((await run("run.sh")).chunks[0]).toMatchObject({ kind: "window", endLine: 2 });
    expect((await run("a.ts")).symbols.map((s) => s.name)).toEqual(["f"]);
    expect((await run("n.md")).chunks[0]?.title).toBe("T");
  });

  test("erro de leitura traz o caminho do arquivo", async () => {
    const file = { path: "x.md", kind: "markdown", sizeBytes: 1, mtimeMs: 0 } as const;
    await expect(extractFile(file, "/nao/existe/x.md", createCodeParser())).rejects.toThrow("x.md");
  });
});
