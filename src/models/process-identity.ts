import { readFileSync } from "node:fs";

/**
 * Processo identificado pelo pid e pelo instante em que nasceu (`/proc/<pid>/stat`, campo 22).
 * O pid sozinho pode ser reaproveitado pelo sistema depois que o processo morre.
 */
export type ProcessIdentity = Readonly<{ pid: number; startTicks: string | null }>;

export type ProcessOps = Readonly<{
  self: ProcessIdentity;
  identify: (pid: number) => ProcessIdentity;
  isAlive: (identity: ProcessIdentity) => boolean;
  /** SIGTERM, espera `graceMs` e então SIGKILL; resolve quando o processo some. */
  terminate: (identity: ProcessIdentity) => Promise<void>;
}>;

export const TERMINATE_GRACE_MS = 5000;
const POLL_MS = 100;
const KILL_WAIT_MS = 2000;
/** Campos depois do ")" do nome: o 1º é o estado (campo 3); o início é o campo 22. */
const STATE_FIELD = 0;
const START_TICKS_FIELD = 19;

type ProcStat = Readonly<{ state: string; startTicks: string }>;

function readProcStat(pid: number): ProcStat | null {
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
    // O nome do processo pode ter espaços e parênteses: os campos seguem o último ")".
    const fields = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
    const state = fields[STATE_FIELD];
    const startTicks = fields[START_TICKS_FIELD];
    return state && startTicks ? { state, startTicks } : null;
  } catch {
    return null; // sem /proc (macOS) ou processo já sumiu
  }
}

export function identifyProcess(pid: number): ProcessIdentity {
  return { pid, startTicks: readProcStat(pid)?.startTicks ?? null };
}

function signalReaches(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // EPERM: o processo existe, só é de outro usuário.
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

export function isProcessAlive(identity: ProcessIdentity): boolean {
  if (!signalReaches(identity.pid)) return false;
  const stat = readProcStat(identity.pid);
  if (!stat) return true;
  // Zumbi já morreu, só falta o pai recolher; outro início = pid reaproveitado.
  if (stat.state === "Z") return false;
  return identity.startTicks === null || stat.startTicks === identity.startTicks;
}

async function waitUntilGone(identity: ProcessIdentity, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (!isProcessAlive(identity)) return true;
    await Bun.sleep(POLL_MS);
  }
  return !isProcessAlive(identity);
}

function sendSignal(pid: number, signal: NodeJS.Signals): void {
  try {
    process.kill(pid, signal);
  } catch {
    // Sumiu entre a checagem e o sinal: é o resultado que queríamos.
  }
}

export async function terminateProcess(
  identity: ProcessIdentity,
  graceMs = TERMINATE_GRACE_MS,
): Promise<void> {
  if (!isProcessAlive(identity)) return;
  sendSignal(identity.pid, "SIGTERM");
  if (await waitUntilGone(identity, graceMs)) return;
  sendSignal(identity.pid, "SIGKILL");
  if (!(await waitUntilGone(identity, KILL_WAIT_MS))) {
    throw new Error(
      `Encerrar o processo ${identity.pid}: continua vivo depois de SIGKILL; esperado que terminasse`,
    );
  }
}

export function systemProcessOps(): ProcessOps {
  return {
    self: identifyProcess(process.pid),
    identify: identifyProcess,
    isAlive: isProcessAlive,
    terminate: (identity) => terminateProcess(identity),
  };
}
