import { readFile } from "node:fs/promises";

const MEMINFO_PATH = "/proc/meminfo";
const KIB_PER_MIB = 1024;

export type MeminfoField = "MemTotal" | "MemAvailable";

/** `/proc/meminfo` traz "Campo:   123456 kB"; devolve MiB, ou null se o campo não existe. */
export function parseMeminfoMiB(text: string, field: MeminfoField): number | null {
  const match = new RegExp(`^${field}:\\s+(\\d+)\\s*kB`, "m").exec(text);
  if (!match?.[1]) return null;
  return Math.floor(Number(match[1]) / KIB_PER_MIB);
}

/** RAM que o sistema diz poder ceder sem swap; null fora do Linux. */
export async function readAvailableRamMiB(): Promise<number | null> {
  try {
    return parseMeminfoMiB(await readFile(MEMINFO_PATH, "utf8"), "MemAvailable");
  } catch {
    return null; // sem /proc/meminfo (não Linux): o manager não consegue conferir a RAM
  }
}
