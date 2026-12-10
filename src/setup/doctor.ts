import { access, constants, stat } from "node:fs/promises";
import { join } from "node:path";
import type { SimePaths } from "../config/paths.ts";
import type { SimeConfig } from "../config/schema.ts";
import { loadConfig, loadCredentials } from "../config/store.ts";
import { ensureVectorExtension } from "../context/vector-extension.ts";
import { readFreeVramMiB } from "../models/vram-probe.ts";
import { probeBrowser } from "../web/browse-page.ts";
import {
  browserExecutablePath,
  currentBrowserAptCommand,
  isBrowserPlatformSupported,
} from "../web/browser-build.ts";
import { queryGpus } from "./hardware.ts";

export type DoctorCheck = Readonly<{ name: string; ok: boolean; detail: string }>;

const NEEDS_CONFIG = "depende de uma config válida; rode: sime setup";

async function isExecutable(file: string): Promise<boolean> {
  try {
    await access(file, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

async function isFile(file: string): Promise<boolean> {
  try {
    return (await stat(file)).isFile();
  } catch {
    return false;
  }
}

async function checkConfig(paths: SimePaths): Promise<{ check: DoctorCheck; config?: SimeConfig }> {
  const name = "Config válida";
  try {
    const config = await loadConfig(paths);
    if (!config) return { check: { name, ok: false, detail: "não encontrada; rode: sime setup" } };
    return { check: { name, ok: true, detail: paths.configFile }, config };
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    return { check: { name, ok: false, detail } };
  }
}

async function checkBinary(config: SimeConfig | undefined): Promise<DoctorCheck> {
  const name = "Binário llama-server";
  if (!config) return { name, ok: false, detail: NEEDS_CONFIG };
  const file = config.runtime.serverBinary;
  const ok = await isExecutable(file);
  return { name, ok, detail: ok ? file : `não existe ou não é executável: ${file}` };
}

async function checkModel(paths: SimePaths, config: SimeConfig | undefined): Promise<DoctorCheck> {
  const name = "Modelo local";
  if (!config) return { name, ok: false, detail: NEEDS_CONFIG };
  const file = join(paths.models, config.localModel.file);
  const ok = await isFile(file);
  return { name, ok, detail: ok ? file : `arquivo ausente: ${file}` };
}

async function checkStrongModel(
  paths: SimePaths,
  config: SimeConfig | undefined,
): Promise<DoctorCheck> {
  const name = "Modelo forte local";
  if (!config) return { name, ok: false, detail: NEEDS_CONFIG };
  if (!config.strongLocalModel) return { name, ok: true, detail: "não configurado (opcional)" };
  const file = join(paths.models, config.strongLocalModel.file);
  const ok = await isFile(file);
  return {
    name,
    ok,
    detail: ok ? `${config.strongLocalModel.id}: ${file}` : `arquivo ausente: ${file}`,
  };
}

async function checkFreeVram(): Promise<DoctorCheck> {
  const name = "VRAM livre";
  const freeMiB = await readFreeVramMiB();
  if (freeMiB === null) return { name, ok: false, detail: "não medida (sem GPU NVIDIA)" };
  return { name, ok: true, detail: `${freeMiB} MiB` };
}

async function checkEmbedding(
  paths: SimePaths,
  config: SimeConfig | undefined,
): Promise<DoctorCheck> {
  const name = "Modelo de embedding";
  if (!config) return { name, ok: false, detail: NEEDS_CONFIG };
  if (!config.embedding) return { name, ok: false, detail: "não configurado; rode: sime setup" };
  const file = join(paths.models, config.embedding.file);
  const ok = await isFile(file);
  return { name, ok, detail: ok ? file : `arquivo ausente: ${file}` };
}

async function checkVectorExtension(paths: SimePaths): Promise<DoctorCheck> {
  const name = "Extensão vetorial (sqlite-vec)";
  try {
    return { name, ok: true, detail: await ensureVectorExtension(paths.runtime) };
  } catch (error) {
    return { name, ok: false, detail: error instanceof Error ? error.message : String(error) };
  }
}

async function checkCredentials(
  paths: SimePaths,
  env: Record<string, string | undefined>,
): Promise<DoctorCheck> {
  const name = "Credencial da Anthropic";
  try {
    const found = await loadCredentials(paths, env);
    const detail = found ? "presente" : "ausente; rode: sime setup";
    return { name, ok: found !== undefined, detail };
  } catch (error) {
    return { name, ok: false, detail: error instanceof Error ? error.message : String(error) };
  }
}

/** Opcional como o modelo forte: ausente não é erro; instalado e sem abrir é, com o apt exato. */
async function checkBrowser(paths: SimePaths): Promise<DoctorCheck> {
  const name = "Navegador (web_browse)";
  if (!isBrowserPlatformSupported())
    return { name, ok: true, detail: "sem build para esta plataforma (opcional)" };
  const executable = browserExecutablePath(paths.runtime);
  if (!(await isExecutable(executable))) {
    return { name, ok: true, detail: "não instalado (opcional); para instalar: sime setup" };
  }
  try {
    await probeBrowser(executable);
    return { name, ok: true, detail: executable };
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    return { name, ok: false, detail: `${reason}. Instale: ${await currentBrowserAptCommand()}` };
  }
}

async function checkNvidiaSmi(): Promise<DoctorCheck> {
  const name = "nvidia-smi";
  const gpus = await queryGpus();
  if (gpus.length === 0) return { name, ok: false, detail: "não respondeu ou sem GPU NVIDIA" };
  return { name, ok: true, detail: gpus.map((gpu) => gpu.name).join(", ") };
}

export async function runDoctor(
  paths: SimePaths,
  env: Record<string, string | undefined>,
): Promise<DoctorCheck[]> {
  const { check, config } = await checkConfig(paths);
  return [
    check,
    await checkBinary(config),
    await checkModel(paths, config),
    await checkStrongModel(paths, config),
    await checkEmbedding(paths, config),
    await checkVectorExtension(paths),
    await checkCredentials(paths, env),
    await checkBrowser(paths),
    await checkNvidiaSmi(),
    await checkFreeVram(),
  ];
}
