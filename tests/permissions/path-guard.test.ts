import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  authorizeRead,
  resolveReadablePath,
  resolveWritablePath,
} from "../../src/permissions/path-guard.ts";
import { makeContext, makeWorkspace } from "../helpers.ts";

const originalHome = process.env.SIME_HOME;
afterEach(() => {
  if (originalHome === undefined) delete process.env.SIME_HOME;
  else process.env.SIME_HOME = originalHome;
});

describe("path-guard", () => {
  test("aceita arquivo dentro do workspace e bloqueia fora", () => {
    const root = makeWorkspace();
    const context = makeContext(root);
    expect(resolveReadablePath("a/b.txt", context)).toBe(join(root, "a/b.txt"));
    expect(() => resolveReadablePath("../fora.txt", context)).toThrow(/fora das raízes/);
  });

  test("symlink que escapa do workspace é bloqueado", () => {
    const root = makeWorkspace();
    const outside = makeWorkspace();
    writeFileSync(join(outside, "x.txt"), "x");
    symlinkSync(outside, join(root, "link"));
    expect(() => resolveReadablePath("link/x.txt", makeContext(root))).toThrow(/fora das raízes/);
  });

  test("readRoots libera leitura mas não escrita", () => {
    const root = makeWorkspace();
    const extra = makeWorkspace();
    const context = { ...makeContext(root), readRoots: [extra] };
    expect(resolveReadablePath(join(extra, "a.txt"), context)).toBe(join(extra, "a.txt"));
    expect(() => resolveWritablePath(join(extra, "a.txt"), context)).toThrow(/fora das raízes/);
  });

  test("pasta de config do sime é sempre bloqueada", () => {
    const home = makeWorkspace();
    process.env.SIME_HOME = home;
    mkdirSync(join(home, "config"));
    const context = { ...makeContext(home), readRoots: [home] };
    expect(() => resolveReadablePath(join(home, "config", "credentials.json"), context)).toThrow(
      /credenciais/,
    );
  });

  test("leitura de .env pede aprovação e escrita é bloqueada", async () => {
    const root = makeWorkspace();
    writeFileSync(join(root, ".env"), "A=1");
    await expect(authorizeRead(".env", makeContext(root, false))).rejects.toThrow(/negada/);
    expect(await authorizeRead(".env", makeContext(root, true))).toBe(join(root, ".env"));
    expect(() => resolveWritablePath(".env", makeContext(root))).toThrow(/\.env/);
  });
});
