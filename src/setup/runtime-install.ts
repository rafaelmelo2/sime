import { copyFile, mkdir, readdir, rename, rm } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import type { SimePaths } from "../config/paths.ts";
import type { RuntimeVariant } from "../config/schema.ts";
import { RUNTIME_ASSETS, RUNTIME_BASE_URL, RUNTIME_BUILD, type RuntimeAsset } from "./catalog.ts";
import { downloadVerified } from "./download.ts";

export type RuntimeSource = Readonly<{
  baseUrl: string;
  assets: (variant: RuntimeVariant) => readonly RuntimeAsset[];
}>;

const DEFAULT_SOURCE: RuntimeSource = {
  baseUrl: RUNTIME_BASE_URL,
  assets: (variant) => RUNTIME_ASSETS[variant],
};
const SERVER_BINARY_NAME = "llama-server";
const CUDART_DIR_PREFIX = "cudart-";
const SHARED_LIB_PATTERN = /\.so(\.|$)/;

async function listFiles(root: string): Promise<{ dir: string; name: string }[]> {
  const entries = await readdir(root, { recursive: true, withFileTypes: true });
  return entries
    .filter((entry) => !entry.isDirectory())
    .map((entry) => ({ dir: entry.parentPath, name: entry.name }));
}

async function findServerBinary(installDir: string): Promise<string | undefined> {
  try {
    const found = (await listFiles(installDir)).find((file) => file.name === SERVER_BINARY_NAME);
    return found ? join(found.dir, found.name) : undefined;
  } catch {
    return undefined;
  }
}

/** Sem as libs do cudart ao lado do binário, o backend CUDA falha em silêncio e cai para CPU. */
async function gatherCudartLibs(installDir: string, binaryDir: string): Promise<void> {
  const files = await listFiles(installDir);
  const libs = files.filter(
    (file) =>
      basename(file.dir).startsWith(CUDART_DIR_PREFIX) && SHARED_LIB_PATTERN.test(file.name),
  );
  for (const lib of libs) await copyFile(join(lib.dir, lib.name), join(binaryDir, lib.name));
}

async function extractTarball(tarball: string, destination: string): Promise<void> {
  const proc = Bun.spawn(["tar", "-xzf", tarball, "-C", destination], {
    stdout: "ignore",
    stderr: "pipe",
  });
  const stderr = await new Response(proc.stderr).text();
  if ((await proc.exited) !== 0) {
    throw new Error(`Falha ao extrair ${tarball}: ${stderr.trim()}`);
  }
}

async function downloadAssets(
  paths: SimePaths,
  assets: readonly RuntimeAsset[],
  baseUrl: string,
): Promise<string[]> {
  const tarballs: string[] = [];
  for (const asset of assets) {
    const destination = join(paths.downloads, asset.file);
    await downloadVerified({ url: `${baseUrl}${asset.file}`, destination, sha256: asset.sha256 });
    tarballs.push(destination);
  }
  return tarballs;
}

async function extractAll(tarballs: readonly string[], installDir: string): Promise<void> {
  const partialDir = `${installDir}.partial`;
  await rm(partialDir, { recursive: true, force: true });
  await mkdir(partialDir, { recursive: true });
  try {
    for (const tarball of tarballs) await extractTarball(tarball, partialDir);
    const binary = await findServerBinary(partialDir);
    if (!binary)
      throw new Error(`${SERVER_BINARY_NAME} não encontrado após extrair em ${partialDir}`);
    await gatherCudartLibs(partialDir, dirname(binary));
  } catch (error) {
    await rm(partialDir, { recursive: true, force: true });
    throw error;
  }
  await rename(partialDir, installDir);
}

/** Devolve o caminho absoluto do llama-server; um LD_LIBRARY_PATH (pasta do binário) basta. */
export async function ensureRuntime(
  paths: SimePaths,
  variant: RuntimeVariant,
  source: RuntimeSource = DEFAULT_SOURCE,
): Promise<string> {
  const installDir = join(paths.runtime, "llama.cpp", `${RUNTIME_BUILD}-${variant}`);
  const existing = await findServerBinary(installDir);
  if (existing) return existing;
  const tarballs = await downloadAssets(paths, source.assets(variant), source.baseUrl);
  await mkdir(dirname(installDir), { recursive: true });
  await extractAll(tarballs, installDir);
  const binary = await findServerBinary(installDir);
  if (!binary) throw new Error(`${SERVER_BINARY_NAME} não encontrado em ${installDir}`);
  return binary;
}
