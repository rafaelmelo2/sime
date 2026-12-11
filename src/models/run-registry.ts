import {
  chmodSync,
  linkSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import type { ProcessOps } from "./process-identity.ts";

/**
 * Estado compartilhado entre as instâncias do sime em `~/.sime/run` (ADR 0008): um registro
 * por servidor, uma trava por servidor, uma lease por instância e a fila de turnos do chat.
 * Toda escrita é atômica (arquivo temporário e `rename`); toda leitura tolera arquivo ausente.
 */
export type ServerKind = "chat" | "embedding";
/** Travas: uma por servidor e uma para numerar a fila. */
type LockName = ServerKind | "queue";

const IdentitySchema = z.object({ pid: z.number().int(), startTicks: z.string().nullable() });

const ServerSpecSchema = z.object({
  /** Identidade da configuração: dois servidores com a mesma chave são intercambiáveis. */
  key: z.string(),
  modelId: z.string(),
  contextTokens: z.number().int(),
  /** Modo legível: "normal", "longo", "forte", "gpu" ou "cpu". */
  label: z.string(),
  /** Pedidos ao mesmo tempo (`-np`). */
  slots: z.number().int().min(1),
  gpuLayers: z.number().int(),
  /** VRAM estimada do servidor; 0 quando roda na CPU. */
  vramMiB: z.number(),
});
export type ServerSpec = z.infer<typeof ServerSpecSchema>;

const ServerRecordSchema = z.discriminatedUnion("status", [
  z.object({
    status: z.literal("loading"),
    spec: ServerSpecSchema,
    owner: IdentitySchema,
    server: IdentitySchema.nullable(),
    at: z.number(),
  }),
  z.object({
    status: z.literal("running"),
    spec: ServerSpecSchema,
    server: IdentitySchema,
    baseUrl: z.string(),
    startedAt: z.number(),
    /** Instância prestes a trocar ou desligar o servidor: ninguém começa a usá-lo agora. */
    hold: IdentitySchema.optional(),
  }),
  z.object({
    status: z.literal("stopped"),
    modelId: z.string(),
    reason: z.string(),
    at: z.number(),
  }),
]);
export type ServerRecord = z.infer<typeof ServerRecordSchema>;
export type RunningRecord = Extract<ServerRecord, { status: "running" }>;

const LeaseSchema = z.object({
  pid: z.number().int(),
  startTicks: z.string().nullable(),
  /** Lote de embedding em andamento nesta instância. */
  embeddingBusy: z.boolean(),
  /**
   * Turno do chat local em andamento nesta instância, desde antes da busca de contexto: segura o
   * repouso do chat e pausa a indexação de todas as telas. Lease de versão antiga = sem turno.
   */
  chatTurnBusy: z.boolean().default(false),
  /** Última atividade da pessoa ou do chat (ms): adia o descarregamento por ociosidade. */
  chatActivityAt: z.number(),
  embeddingActivityAt: z.number(),
});
export type LeaseRecord = z.infer<typeof LeaseSchema>;

export type RunRegistryOptions = Readonly<{
  dir: string;
  processes: ProcessOps;
  /** Trava sem conteúdo legível há mais que isso é considerada abandonada. */
  unreadableLockMs?: number;
}>;

export type QueueTicket = Readonly<{ name: string }>;

export type RunRegistry = Readonly<{
  processes: ProcessOps;
  /** Espera a trava do servidor até `waitMs`; devolve a função que a solta. */
  lock: (kind: ServerKind, waitMs: number) => Promise<() => void>;
  tryLock: (kind: ServerKind) => (() => void) | null;
  readServer: (kind: ServerKind) => ServerRecord | null;
  writeServer: (kind: ServerKind, record: ServerRecord) => void;
  /** Leases de processos vivos; as de processos mortos são apagadas aqui. */
  liveLeases: () => LeaseRecord[];
  writeLease: (lease: LeaseRecord) => void;
  removeLease: (pid: number) => void;
  /** Pega o próximo número da fila (monotônico, sob trava) e cria o ticket. */
  enqueue: () => Promise<QueueTicket>;
  /** Posição (0 = primeiro) entre os tickets vivos; -1 se o ticket sumiu. */
  queuePosition: (ticket: QueueTicket) => number;
  /** Tickets vivos em ordem de chegada; `own` marca os desta instância. */
  tickets: () => ReadonlyArray<Readonly<{ name: string; own: boolean }>>;
  dequeue: (ticket: QueueTicket) => void;
}>;

const LOCK_POLL_MS = 50;
const UNREADABLE_LOCK_MS = 10_000;
const QUEUE_LOCK_WAIT_MS = 10_000;
const TICKET_DIGITS = 15;
/** Temporário ou trava renomeada esquecidos por um processo que morreu no meio. */
const LEFTOVER_MS = 60_000;
const DIR_MODE = 0o700;
const FILE_MODE = 0o600;

const TicketSchema = IdentitySchema;

function readJson(file: string): unknown {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return null; // ausente ou escrito pela metade: quem chama trata como "não existe"
  }
}

function uniqueSuffix(pid: number): string {
  return `${pid}.${crypto.randomUUID().slice(0, 8)}`;
}

function writeAtomic(file: string, data: unknown, pid: number): void {
  const temp = `${file}.${uniqueSuffix(pid)}.tmp`;
  writeFileSync(temp, JSON.stringify(data), { mode: FILE_MODE });
  renameSync(temp, file);
}

function readText(file: string): string | null {
  try {
    return readFileSync(file, "utf8");
  } catch {
    return null;
  }
}

/** Pasta só do usuário: o estado diz quais processos e portas o sime usa. */
function ensurePrivateDir(dir: string): void {
  mkdirSync(dir, { recursive: true, mode: DIR_MODE });
  chmodSync(dir, DIR_MODE);
}

function removeLeftovers(dir: string): void {
  for (const name of readdirSync(dir)) {
    if (!name.endsWith(".tmp") && !name.endsWith(".stale")) continue;
    const file = join(dir, name);
    try {
      if (Date.now() - statSync(file).mtimeMs > LEFTOVER_MS) removeQuietly(file);
    } catch {
      // Já sumiu.
    }
  }
}

function removeQuietly(file: string): void {
  rmSync(file, { force: true });
}

export function createRunRegistry(options: RunRegistryOptions): RunRegistry {
  const { dir, processes } = options;
  const leasesDir = join(dir, "leases");
  const queueDir = join(dir, "queue");
  const unreadableLockMs = options.unreadableLockMs ?? UNREADABLE_LOCK_MS;
  for (const folder of [dir, leasesDir, queueDir]) {
    ensurePrivateDir(folder);
    removeLeftovers(folder);
  }
  const self = processes.self;

  const lockFile = (kind: LockName) => join(dir, `${kind}.lock`);
  const serverFile = (kind: ServerKind) => join(dir, `${kind}-server.json`);
  const leaseFile = (pid: number) => join(leasesDir, `${pid}.json`);

  /** Conteúdo da trava se o dono morreu (ou ela está ilegível há muito); null se está viva. */
  function staleContent(file: string): string | null {
    const content = readText(file);
    if (content === null) return null;
    // O token é só do dono; para julgar basta a identidade (aceita trava sem token).
    const parsed = IdentitySchema.safeParse(readJson(file));
    if (parsed.success) return processes.isAlive(parsed.data) ? null : content;
    try {
      return Date.now() - statSync(file).mtimeMs > unreadableLockMs ? content : null;
    } catch {
      return null; // sumiu enquanto olhávamos: a próxima tentativa decide
    }
  }

  /**
   * Quebra a trava julgada morta. Renomeia antes de apagar e compara com o que foi julgado:
   * se nesse meio-tempo outro processo já quebrou e criou uma trava viva, ela volta ao lugar
   * pelo `link` (que não sobrescreve).
   */
  function breakStaleLock(file: string, judged: string): void {
    const stale = `${file}.${uniqueSuffix(self.pid)}.stale`;
    try {
      renameSync(file, stale);
    } catch {
      return;
    }
    if (readText(stale) !== judged) {
      try {
        linkSync(stale, file);
      } catch {
        // Já existe outra trava: quem perdeu a sua descobre no `unlock` e não apaga a alheia.
      }
    }
    removeQuietly(stale);
  }

  function tryLock(kind: LockName): (() => void) | null {
    const file = lockFile(kind);
    const temp = `${file}.${uniqueSuffix(self.pid)}.tmp`;
    const content = JSON.stringify({ ...self, token: crypto.randomUUID() });
    writeFileSync(temp, content, { mode: FILE_MODE });
    try {
      linkSync(temp, file); // atômico: falha com EEXIST se a trava já existe
      // Só apaga se a trava ainda é esta: outro processo pode tê-la quebrado por engano.
      return () => {
        if (readText(file) === content) removeQuietly(file);
      };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      const judged = staleContent(file);
      if (judged !== null) breakStaleLock(file, judged);
      return null;
    } finally {
      removeQuietly(temp);
    }
  }

  async function lock(kind: LockName, waitMs: number): Promise<() => void> {
    const deadline = Date.now() + waitMs;
    for (;;) {
      const unlock = tryLock(kind);
      if (unlock) return unlock;
      if (Date.now() >= deadline) {
        const holder = readJson(lockFile(kind));
        throw new Error(
          `Trava do servidor de ${kind} ocupada por mais de ${Math.round(waitMs / 1000)}s (dono: ${JSON.stringify(holder)}); esperado que fosse liberada. Se nenhum sime estiver aberto, apague ${lockFile(kind)}`,
        );
      }
      await Bun.sleep(LOCK_POLL_MS);
    }
  }

  function liveLeases(): LeaseRecord[] {
    const leases: LeaseRecord[] = [];
    for (const name of readdirSync(leasesDir)) {
      if (!name.endsWith(".json")) continue;
      const file = join(leasesDir, name);
      const parsed = LeaseSchema.safeParse(readJson(file));
      if (!parsed.success) continue;
      if (processes.isAlive(parsed.data)) leases.push(parsed.data);
      else removeQuietly(file);
    }
    return leases;
  }

  type LiveTicket = Readonly<{ name: string; own: boolean }>;

  function liveTickets(): LiveTicket[] {
    const names = readdirSync(queueDir)
      .filter((name) => /^\d+\.json$/.test(name))
      .sort();
    const live: LiveTicket[] = [];
    for (const name of names) {
      const parsed = TicketSchema.safeParse(readJson(join(queueDir, name)));
      if (!parsed.success) continue; // o `rename` atômico evita ticket pela metade
      if (processes.isAlive(parsed.data)) live.push({ name, own: parsed.data.pid === self.pid });
      else removeQuietly(join(queueDir, name));
    }
    return live;
  }

  const counterFile = join(queueDir, "counter");

  async function enqueue(): Promise<QueueTicket> {
    const unlock = await lock("queue", QUEUE_LOCK_WAIT_MS);
    try {
      // Número monotônico sob trava: a ordem dos nomes é a ordem de chegada.
      const next = (Number(readText(counterFile)) || 0) + 1;
      writeAtomic(counterFile, next, self.pid);
      const name = `${String(next).padStart(TICKET_DIGITS, "0")}.json`;
      writeAtomic(join(queueDir, name), self, self.pid);
      return { name };
    } finally {
      unlock();
    }
  }

  return {
    processes,
    lock,
    tryLock,
    readServer: (kind) => {
      const parsed = ServerRecordSchema.safeParse(readJson(serverFile(kind)));
      return parsed.success ? parsed.data : null;
    },
    writeServer: (kind, record) => writeAtomic(serverFile(kind), record, self.pid),
    liveLeases,
    writeLease: (lease) => writeAtomic(leaseFile(lease.pid), lease, self.pid),
    removeLease: (pid) => removeQuietly(leaseFile(pid)),
    enqueue,
    queuePosition: (ticket) => liveTickets().findIndex((entry) => entry.name === ticket.name),
    tickets: liveTickets,
    dequeue: (ticket) => removeQuietly(join(queueDir, ticket.name)),
  };
}
