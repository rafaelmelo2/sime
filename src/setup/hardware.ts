import { statfs } from "node:fs/promises";
import { cpus, release, totalmem } from "node:os";
import { dirname } from "node:path";
import type { SimePaths } from "../config/paths.ts";

export type GpuInfo = Readonly<{ name: string; vramMiB: number; driverVersion: string }>;

export type HardwareInfo = Readonly<{
  os: string;
  isWsl: boolean;
  cpuModel: string;
  cpuCores: number;
  ramBytes: number;
  freeDiskBytes: number;
  gpus: readonly GpuInfo[];
}>;

const NVIDIA_SMI_ARGS = [
  "--query-gpu=name,memory.total,driver_version",
  "--format=csv,noheader,nounits",
];
const NVIDIA_SMI_CANDIDATES = ["nvidia-smi", "/usr/lib/wsl/lib/nvidia-smi"];
const NVIDIA_SMI_TIMEOUT_MS = 5000;

/** Nome pode conter vírgula; vram e driver são sempre os dois últimos campos. */
export function parseNvidiaSmiCsv(text: string): GpuInfo[] {
  const lines = text.split("\n").filter((line) => line.trim() !== "");
  return lines.map(parseGpuLine);
}

function parseGpuLine(line: string): GpuInfo {
  const parts = line.split(",").map((part) => part.trim());
  const vramMiB = Number(parts.at(-2));
  const driverVersion = parts.at(-1);
  if (parts.length < 3 || !Number.isFinite(vramMiB) || !driverVersion) {
    throw new Error(`Linha do nvidia-smi inválida: "${line}". Esperado: "nome, vram MiB, driver"`);
  }
  return { name: parts.slice(0, -2).join(", "), vramMiB, driverVersion };
}

async function runNvidiaSmi(command: string): Promise<string | undefined> {
  try {
    const proc = Bun.spawn([command, ...NVIDIA_SMI_ARGS], {
      stdout: "pipe",
      stderr: "ignore",
      timeout: NVIDIA_SMI_TIMEOUT_MS,
    });
    const output = await new Response(proc.stdout).text();
    return (await proc.exited) === 0 ? output : undefined;
  } catch {
    // Binário ausente neste caminho: tenta o próximo candidato.
    return undefined;
  }
}

/** Sem nvidia-smi funcional, lista vazia. */
export async function queryGpus(): Promise<GpuInfo[]> {
  for (const command of NVIDIA_SMI_CANDIDATES) {
    const output = await runNvidiaSmi(command);
    if (output !== undefined) return parseNvidiaSmiCsv(output);
  }
  return [];
}

async function freeBytesAt(path: string): Promise<number> {
  try {
    const stats = await statfs(path);
    return stats.bavail * stats.bsize;
  } catch {
    // A raiz SIME_HOME pode ainda não existir: mede o diretório pai.
    const parent = dirname(path);
    if (parent === path) throw new Error(`Não consegui medir o disco em ${path}`);
    return freeBytesAt(parent);
  }
}

export async function detectHardware(paths: Pick<SimePaths, "root">): Promise<HardwareInfo> {
  const processors = cpus();
  return {
    os: process.platform,
    isWsl: release().toLowerCase().includes("microsoft"),
    cpuModel: processors[0]?.model ?? "desconhecida",
    cpuCores: processors.length,
    ramBytes: totalmem(),
    freeDiskBytes: await freeBytesAt(paths.root),
    gpus: await queryGpus(),
  };
}
