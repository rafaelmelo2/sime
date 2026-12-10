import { afterEach, beforeEach, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { resolveSimePaths, type SimePaths } from "../../src/config/paths.ts";
import { ensureRuntime, type RuntimeSource } from "../../src/setup/runtime-install.ts";

let home: string;
let paths: SimePaths;
let server: ReturnType<typeof Bun.serve>;
let hits: number;
let source: RuntimeSource;

async function makeTarball(workDir: string, name: string, files: Record<string, string>) {
  const root = join(workDir, `src-${name}`);
  for (const [relative, text] of Object.entries(files)) {
    await mkdir(dirname(join(root, relative)), { recursive: true });
    await writeFile(join(root, relative), text, { mode: 0o755 });
  }
  const tarball = join(workDir, `${name}.tar.gz`);
  await Bun.spawn(["tar", "-czf", tarball, "-C", root, "."]).exited;
  const bytes = Buffer.from(await Bun.file(tarball).arrayBuffer());
  return {
    file: `${name}.tar.gz`,
    sha256: createHash("sha256").update(bytes).digest("hex"),
    bytes,
  };
}

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), "sime-rt-"));
  paths = resolveSimePaths({ SIME_HOME: home });
  hits = 0;
  const work = join(home, "fixtures");
  const main = await makeTarball(work, "llama-fake", { "llama-fake/llama-server": "#!/bin/sh\n" });
  const cudart = await makeTarball(work, "cudart-fake", {
    "cudart-fake/libcudart.so.12": "x",
    "cudart-fake/libcublas.so.12": "y",
    "cudart-fake/README.txt": "z",
  });
  const byFile = new Map([main, cudart].map((asset) => [asset.file, asset.bytes]));
  server = Bun.serve({
    port: 0,
    fetch(request) {
      hits++;
      const body = byFile.get(new URL(request.url).pathname.slice(1));
      return body ? new Response(body) : new Response("nope", { status: 404 });
    },
  });
  source = {
    baseUrl: `http://localhost:${server.port}/`,
    assets: () => [main, cudart].map(({ file, sha256 }) => ({ file, sha256 })),
  };
});
afterEach(async () => {
  await server.stop(true);
  await rm(home, { recursive: true, force: true });
});

test("extrai, acha o llama-server e copia as libs do cudart para a pasta do binário", async () => {
  const binary = await ensureRuntime(paths, "cuda-12.8", source);
  expect(binary.endsWith("/llama-fake/llama-server")).toBe(true);
  expect((await stat(binary)).isFile()).toBe(true);
  const siblings = await readdir(dirname(binary));
  expect(siblings).toContain("libcudart.so.12");
  expect(siblings).toContain("libcublas.so.12");
  expect(siblings).not.toContain("README.txt");
});

test("é idempotente: segunda chamada não baixa de novo", async () => {
  const first = await ensureRuntime(paths, "cuda-12.8", source);
  const hitsAfterFirst = hits;
  expect(await ensureRuntime(paths, "cuda-12.8", source)).toBe(first);
  expect(hits).toBe(hitsAfterFirst);
});
