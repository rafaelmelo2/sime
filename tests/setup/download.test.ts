import { afterEach, beforeEach, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { downloadVerified } from "../../src/setup/download.ts";

const content = Buffer.from("conteudo de teste ".repeat(1000));
const sha256 = createHash("sha256").update(content).digest("hex");
let dir: string;
let requests: (string | null)[];
let server: ReturnType<typeof Bun.serve>;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "sime-dl-"));
  requests = [];
  server = Bun.serve({
    port: 0,
    fetch(request) {
      const range = request.headers.get("range");
      requests.push(range);
      if (!range) return new Response(content);
      const start = Number(/bytes=(\d+)-/.exec(range)?.[1]);
      return new Response(content.subarray(start), { status: 206 });
    },
  });
});
afterEach(async () => {
  await server.stop(true);
  await rm(dir, { recursive: true, force: true });
});

const urlOf = () => `http://localhost:${server.port}/file.bin`;

test("baixa, confere hash e cria marcador", async () => {
  const destination = join(dir, "file.bin");
  await downloadVerified({ url: urlOf(), destination, sha256, expectedBytes: content.length });
  expect(Buffer.from(await Bun.file(destination).arrayBuffer()).equals(content)).toBe(true);
  expect((await stat(`${destination}.verified`)).isFile()).toBe(true);
  await expect(stat(`${destination}.part`)).rejects.toThrow();
});

test("é idempotente: segunda chamada não faz requisição", async () => {
  const destination = join(dir, "file.bin");
  await downloadVerified({ url: urlOf(), destination, sha256 });
  await downloadVerified({ url: urlOf(), destination, sha256 });
  expect(requests.length).toBe(1);
});

test("sem marcador, calcula hash e recria o marcador sem baixar", async () => {
  const destination = join(dir, "file.bin");
  await writeFile(destination, content);
  await downloadVerified({ url: urlOf(), destination, sha256 });
  expect(requests.length).toBe(0);
  expect((await stat(`${destination}.verified`)).isFile()).toBe(true);
});

test("retoma de um .part usando Range", async () => {
  const destination = join(dir, "file.bin");
  await writeFile(`${destination}.part`, content.subarray(0, 500));
  await downloadVerified({ url: urlOf(), destination, sha256 });
  expect(requests).toEqual(["bytes=500-"]);
  expect(Buffer.from(await Bun.file(destination).arrayBuffer()).equals(content)).toBe(true);
});

test("hash errado dá erro com esperado e obtido e apaga o .part", async () => {
  const destination = join(dir, "file.bin");
  const wrong = "0".repeat(64);
  await expect(downloadVerified({ url: urlOf(), destination, sha256: wrong })).rejects.toThrow(
    `esperado ${wrong}, obtido ${sha256}`,
  );
  await expect(stat(`${destination}.part`)).rejects.toThrow();
  await expect(stat(destination)).rejects.toThrow();
});

test("reporta progresso", async () => {
  const seen: number[] = [];
  await downloadVerified({
    url: urlOf(),
    destination: join(dir, "file.bin"),
    sha256,
    onProgress: (progress) => seen.push(progress.downloadedBytes),
  });
  expect(seen.at(-1)).toBe(content.length);
});
