import { closeSync, mkdirSync, openSync } from "node:fs";
import { join } from "node:path";
import type { SimePaths } from "../config/paths.ts";
import { loadConfig } from "../config/store.ts";
import { type ProcessIdentity, systemProcessOps } from "../models/process-identity.ts";
import {
  createRunRegistry,
  type RunningRecord,
  type RunRegistry,
  type ServerKind,
} from "../models/run-registry.ts";
import { createSharedServer, LAST_SCREEN_REASON } from "../models/shared-server.ts";
import { createSlotCache } from "../models/slot-cache.ts";
import { CHAT_SLOT_STATE_FILE, promptCacheMaxBytes } from "./model-manager-runtime.ts";

/** Comando interno (fora do `--help`): o processo de saída que desliga os servidores. */
export const RELEASE_COMMAND = "__release-servers";
const RELEASE_LOG = "release.log";
/** Quanto o processo de saída espera a tela terminar de sair antes de seguir mesmo assim. */
const PARENT_EXIT_WAIT_MS = 30_000;
const PARENT_POLL_MS = 50;

export type HandOff = "spawned" | "not-needed" | "failed";

/** Executável compilado: `Bun.main` fica no sistema de arquivos embutido. */
function selfCommand(): string[] {
  return Bun.main.startsWith("/$bunfs/") ? [process.execPath] : [process.execPath, Bun.main];
}

/**
 * Saída rápida (ADR 0008): com a lease já apagada, se nenhuma outra tela está aberta, entrega
 * o desligamento dos servidores (e o salvamento do slot) a um `sime` solto do terminal, que
 * espera esta tela sair. Assim o terminal volta na hora e nada fica órfão, mesmo se esta tela
 * morrer logo depois (segundo Ctrl+C, terminal fechado). Sem outra tela, sobe sempre: um lote
 * de embedding ou uma carga podem estar começando agora.
 */
export function handOffServerRelease(
  paths: SimePaths,
  registry: RunRegistry,
  spawn: (argv: string[], logFile: string) => void = spawnDetached,
): HandOff {
  try {
    const self = registry.processes.self;
    if (registry.liveLeases().some((lease) => lease.pid !== self.pid)) return "not-needed";
    const argv = [...selfCommand(), RELEASE_COMMAND, String(self.pid), self.startTicks ?? ""];
    spawn(argv, join(paths.logs, RELEASE_LOG));
    return "spawned";
  } catch {
    return "failed";
  }
}

function spawnDetached(argv: string[], logFile: string): void {
  mkdirSync(join(logFile, ".."), { recursive: true });
  const logFd = openSync(logFile, "a");
  try {
    const child = Bun.spawn(argv, {
      detached: true,
      stdin: "ignore",
      stdout: logFd,
      stderr: logFd,
      env: process.env,
    });
    child.unref();
  } finally {
    closeSync(logFd);
  }
}

async function waitUntilGone(
  registry: RunRegistry,
  parent: ProcessIdentity,
  timeoutMs: number,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (registry.processes.isAlive(parent) && Date.now() < deadline)
    await Bun.sleep(PARENT_POLL_MS);
}

export type ReleaseRequest = Readonly<{
  registry: RunRegistry;
  /** A tela que saiu: o desligamento espera ela terminar (nada dela fica em andamento). */
  parent: ProcessIdentity;
  /** Antes de desligar o chat: salva a conversa que está no slot (ADR 0009). */
  beforeChatStop?: (record: RunningRecord) => Promise<void>;
  parentWaitMs?: number;
}>;

/**
 * Desliga chat e embedding se nenhuma tela do sime sobrou, com as mesmas regras da saída da
 * última tela (`hold`, trava, leases). Este processo não tem lease: toda lease viva é outra tela.
 */
export async function releaseServersIfLast(request: ReleaseRequest): Promise<void> {
  const { registry } = request;
  await waitUntilGone(registry, request.parent, request.parentWaitMs ?? PARENT_EXIT_WAIT_MS);
  const release = (kind: ServerKind) =>
    createSharedServer({
      kind,
      registry,
      now: Date.now,
      isBusy: () => false,
      lastActivityAt: () => 0,
      idleMs: 0,
      start: () => Promise.reject(new Error("O processo de saída nunca sobe servidor")),
      ...(kind === "chat" && request.beforeChatStop ? { beforeStop: request.beforeChatStop } : {}),
    }).releaseIfLast(LAST_SCREEN_REASON);
  const results = await Promise.allSettled([release("chat"), release("embedding")]);
  for (const result of results)
    if (result.status === "rejected")
      process.stderr.write(`sime: desligar servidor na saída: ${String(result.reason)}\n`);
}

/** `sime __release-servers <pid> <início>`: roda no processo solto criado pela tela que saiu. */
export async function runServerRelease(paths: SimePaths, args: readonly string[]): Promise<void> {
  const pid = Number(args[0]);
  if (!Number.isInteger(pid) || pid <= 0)
    throw new Error(`${RELEASE_COMMAND}: pid da tela inválido "${args[0]}"; esperado inteiro`);
  const slotCache = createSlotCache({
    dir: paths.promptCache,
    stateFile: join(paths.run, CHAT_SLOT_STATE_FILE),
    // Só salva quem já está no slot (o estado diz o nome): não precisa da identidade.
    identityOf: () => null,
    now: Date.now,
    onActivity: () => {},
    maxBytes: promptCacheMaxBytes(await loadConfig(paths).catch(() => undefined)),
  });
  await releaseServersIfLast({
    registry: createRunRegistry({ dir: paths.run, processes: systemProcessOps() }),
    parent: { pid, startTicks: args[1] || null },
    beforeChatStop: (record) => slotCache.saveBeforeStop(record),
  });
}
