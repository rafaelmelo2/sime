const NVIDIA_SMI_ARGS = ["--query-gpu=memory.free", "--format=csv,noheader,nounits"];
const NVIDIA_SMI_CANDIDATES = ["nvidia-smi", "/usr/lib/wsl/lib/nvidia-smi"];
const NVIDIA_SMI_TIMEOUT_MS = 5000;

/** Uma linha por GPU, em MiB; devolve a maior (o llama-server usa uma GPU só). */
export function parseFreeVramMiB(text: string): number | null {
  const values = text
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "")
    .map(Number);
  if (values.length === 0 || values.some((value) => !Number.isFinite(value) || value < 0)) {
    return null;
  }
  return Math.max(...values);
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

/** VRAM livre em MiB; null em máquina sem NVIDIA ou com leitura inválida (não é falha). */
export async function readFreeVramMiB(): Promise<number | null> {
  for (const command of NVIDIA_SMI_CANDIDATES) {
    const output = await runNvidiaSmi(command);
    if (output !== undefined) return parseFreeVramMiB(output);
  }
  return null;
}
