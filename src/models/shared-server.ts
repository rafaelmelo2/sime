import type { ProcessIdentity } from "./process-identity.ts";
import type {
  RunningRecord,
  RunRegistry,
  ServerKind,
  ServerRecord,
  ServerSpec,
} from "./run-registry.ts";

/** O que a instância vê acontecer com o servidor, por ela mesma ou por outra tela do sime. */
export type LifecycleEvent =
  | { type: "loading"; spec: ServerSpec; reason: string }
  | { type: "loaded"; spec: ServerSpec; reason: string }
  | { type: "unloaded"; modelId: string; reason: string }
  | { type: "status"; message: string };

/** `spec` volta quando a subida ajustou algo (camadas, slots); ausente = o pedido. */
export type StartedServer = Readonly<{
  server: ProcessIdentity;
  baseUrl: string;
  spec?: ServerSpec;
}>;

export type SharedServerOptions = Readonly<{
  kind: ServerKind;
  registry: RunRegistry;
  now: () => number;
  /** Sobe o processo; `onSpawn` grava o pid assim que ele existe (para limpar órfão se a subida cair). */
  start: (spec: ServerSpec, onSpawn: (server: ProcessIdentity) => void) => Promise<StartedServer>;
  /** Alguém está usando o servidor agora; `includeSelf` conta também esta instância. */
  isBusy: (includeSelf: boolean) => boolean;
  /** Última atividade entre todas as instâncias (ms). */
  lastActivityAt: () => number;
  /** 0 desliga o descarregamento por ociosidade. */
  idleMs: number;
  onEvent?: (event: LifecycleEvent) => void;
  /** Roda antes de desligar um servidor em uso normal (ex.: salvar o slot, ADR 0009); erro é ignorado. */
  beforeStop?: (record: RunningRecord) => Promise<void>;
  lockWaitMs?: number;
  /** Quanto esperar outra instância terminar de usar antes de trocar o servidor. */
  switchWaitMs?: number;
  pollMs?: number;
}>;

export type EnsureRequest = Readonly<{
  /** Motivo legível da carga ("primeira mensagem", "janela longa"...). */
  reason: string;
  /** Aceita um servidor diferente quando a troca teria de esperar (ex.: janela longa serve o normal). */
  accept?: (running: ServerSpec) => boolean;
  /** Status mostrado uma vez enquanto espera outra instância liberar o servidor. */
  waitMessage: string;
  /** Chamado antes de cada espera; a função devolvida roda depois dela (ex.: devolver o ticket). */
  pauseWhileWaiting?: () => () => Promise<void>;
}>;

export type RunningServer = Readonly<{ baseUrl: string; spec: ServerSpec }>;

export type SharedServer = Readonly<{
  ensure: (spec: ServerSpec, request: EnsureRequest) => Promise<RunningServer>;
  /** Servidor em uso agora, lido sem trava; null quando parado, subindo ou em troca. */
  current: () => RunningServer | null;
  record: () => ServerRecord | null;
  /** Desliga o servidor se ele passou de `idleMs` sem uso; não espera trava ocupada. */
  stopIfIdle: () => Promise<void>;
  /** Desliga o servidor que satisfaz `matches`, esperando quem o usa (inclusive esta instância). */
  evict: (matches: (spec: ServerSpec) => boolean, reason: string, waitMs?: number) => Promise<void>;
  /** Saída desta instância: desliga o servidor se nenhuma outra lease viva sobrou. */
  releaseIfLast: (reason: string) => Promise<void>;
  /** Compara o registro com o último visto e emite as mudanças feitas por outras telas. */
  observe: () => void;
}>;

/** Motivo gravado quando a última tela sai (pela própria tela ou pelo processo de saída). */
export const LAST_SCREEN_REASON = "a última tela do sime foi fechada";
const LOCK_WAIT_MS = 180_000;
const SWITCH_WAIT_MS = 120_000;
const POLL_MS = 250;
const IDLE_REASON_PREFIX = "sem uso há";

function versionOf(record: ServerRecord | null): string {
  if (!record) return "none";
  if (record.status === "running") return `running:${record.server.pid}:${record.startedAt}`;
  if (record.status === "loading") return `loading:${record.owner.pid}:${record.at}`;
  return `stopped:${record.at}`;
}

function toRunning(record: RunningRecord): RunningServer {
  return { baseUrl: record.baseUrl, spec: record.spec };
}

export function createSharedServer(options: SharedServerOptions): SharedServer {
  const { kind, registry, now } = options;
  const processes = registry.processes;
  const lockWaitMs = options.lockWaitMs ?? LOCK_WAIT_MS;
  const switchWaitMs = options.switchWaitMs ?? SWITCH_WAIT_MS;
  const pollMs = options.pollMs ?? POLL_MS;
  let lastSeen: string | undefined;

  function emit(event: LifecycleEvent): void {
    options.onEvent?.(event);
  }

  function write(record: ServerRecord): void {
    registry.writeServer(kind, record);
    lastSeen = versionOf(record);
  }

  function stopped(modelId: string, reason: string): ServerRecord {
    return { status: "stopped", modelId, reason, at: now() };
  }

  async function terminate(record: RunningRecord): Promise<void> {
    try {
      await options.beforeStop?.(record);
    } catch {
      // Salvar é otimização: desligar vem antes.
    }
    await processes.terminate(record.server);
  }

  /** Corrige o que um processo morto deixou para trás; só roda com a trava na mão. */
  async function reconcile(record: ServerRecord | null): Promise<ServerRecord | null> {
    if (!record || record.status === "stopped") return record;
    if (record.status === "loading") {
      // Com a trava na mão, "subindo" só sobra de quem morreu no meio: o processo vira órfão.
      if (record.server) await processes.terminate(record.server);
      const next = stopped(record.spec.modelId, "a carga anterior foi interrompida");
      write(next);
      return next;
    }
    if (!processes.isAlive(record.server)) {
      const next = stopped(record.spec.modelId, "o servidor encerrou sozinho");
      write(next);
      return next;
    }
    if (record.hold) {
      const { hold: _hold, ...rest } = record;
      write(rest);
      return rest;
    }
    return record;
  }

  /**
   * Desliga o servidor se ninguém mais o usa. Marca `hold` antes de olhar quem está ocupado:
   * quem começa a usar marca-se ocupado antes de ler o registro, então um dos dois vê o outro.
   */
  async function vacate(record: RunningRecord, reason: string, includeSelf: boolean) {
    write({ ...record, hold: processes.self });
    if (options.isBusy(includeSelf)) {
      write(record);
      return false;
    }
    await terminate(record);
    write(stopped(record.spec.modelId, reason));
    emit({ type: "unloaded", modelId: record.spec.modelId, reason });
    return true;
  }

  async function load(spec: ServerSpec, reason: string): Promise<RunningServer> {
    const owner = processes.self;
    write({ status: "loading", spec, owner, server: null, at: now() });
    emit({ type: "loading", spec, reason });
    let started: StartedServer;
    try {
      started = await options.start(spec, (server) =>
        write({ status: "loading", spec, owner, server, at: now() }),
      );
    } catch (error) {
      write(stopped(spec.modelId, "a carga falhou"));
      throw error;
    }
    const actual = started.spec ?? spec;
    const record: RunningRecord = {
      status: "running",
      spec: actual,
      server: started.server,
      baseUrl: started.baseUrl,
      startedAt: now(),
    };
    write(record);
    emit({ type: "loaded", spec: actual, reason });
    return toRunning(record);
  }

  async function ensureLocked(
    spec: ServerSpec,
    request: EnsureRequest,
  ): Promise<RunningServer | "wait"> {
    const record = await reconcile(registry.readServer(kind));
    if (record?.status === "running") {
      if (record.spec.key === spec.key) return toRunning(record);
      const reason = `troca para ${spec.label}`;
      if (!(await vacate(record, reason, false))) {
        return request.accept?.(record.spec) ? toRunning(record) : "wait";
      }
    }
    return load(spec, request.reason);
  }

  async function withLock<T>(task: () => Promise<T>): Promise<T> {
    const unlock = await registry.lock(kind, lockWaitMs);
    try {
      return await task();
    } finally {
      unlock();
    }
  }

  function current(): RunningServer | null {
    const record = registry.readServer(kind);
    if (record?.status !== "running" || record.hold) return null;
    return processes.isAlive(record.server) ? toRunning(record) : null;
  }

  async function ensure(spec: ServerSpec, request: EnsureRequest): Promise<RunningServer> {
    const fast = current();
    if (fast && fast.spec.key === spec.key) return fast;
    const deadline = now() + switchWaitMs;
    let notified = false;
    for (;;) {
      const outcome = await withLock(() => ensureLocked(spec, request));
      if (outcome !== "wait") return outcome;
      if (now() >= deadline) {
        throw new Error(
          `Trocar o servidor de ${kind} para ${spec.label}: outra tela do sime o usa há mais de ${Math.round(switchWaitMs / 1000)}s; esperado que ela terminasse o turno. Tente de novo quando ela terminar.`,
        );
      }
      if (!notified) emit({ type: "status", message: request.waitMessage });
      notified = true;
      const resume = request.pauseWhileWaiting?.();
      await Bun.sleep(pollMs);
      await resume?.();
    }
  }

  async function stopIfIdle(): Promise<void> {
    if (options.idleMs <= 0) return;
    const unlock = registry.tryLock(kind);
    if (!unlock) return;
    try {
      const record = await reconcile(registry.readServer(kind));
      if (record?.status !== "running") return;
      const idleSince = Math.max(record.startedAt, options.lastActivityAt());
      if (now() - idleSince < options.idleMs || options.isBusy(true)) return;
      const seconds = Math.round(options.idleMs / 1000);
      await vacate(record, `${IDLE_REASON_PREFIX} ${seconds}s`, true);
    } finally {
      unlock();
    }
  }

  async function evict(
    matches: (spec: ServerSpec) => boolean,
    reason: string,
    waitMs = switchWaitMs,
  ): Promise<void> {
    const deadline = now() + waitMs;
    for (;;) {
      const done = await withLock(async () => {
        const record = await reconcile(registry.readServer(kind));
        if (record?.status !== "running" || !matches(record.spec)) return true;
        return vacate(record, reason, true);
      });
      if (done) return;
      if (now() >= deadline) {
        throw new Error(
          `Liberar o servidor de ${kind}: continua em uso depois de ${Math.round(waitMs / 1000)}s; esperado que o lote atual terminasse`,
        );
      }
      await Bun.sleep(pollMs);
    }
  }

  async function releaseIfLast(reason: string): Promise<void> {
    await withLock(async () => {
      const record = await reconcile(registry.readServer(kind));
      if (record?.status !== "running") return;
      // `hold` antes de olhar as leases: uma tela que abre agora grava a lease antes de ler o
      // registro, então ou ela vê o `hold` (e espera a trava) ou nós vemos a lease dela.
      write({ ...record, hold: processes.self });
      const others = registry.liveLeases().filter((lease) => lease.pid !== processes.self.pid);
      if (others.length > 0) {
        write(record);
        return;
      }
      await terminate(record);
      write(stopped(record.spec.modelId, reason));
      emit({ type: "unloaded", modelId: record.spec.modelId, reason });
    });
  }

  function observe(): void {
    const record = registry.readServer(kind);
    const version = versionOf(record);
    if (version === lastSeen) return;
    const previous = lastSeen;
    lastSeen = version;
    if (record?.status === "loading" && previous !== undefined)
      emit({ type: "loading", spec: record.spec, reason: "outra tela do sime está carregando" });
    else if (record?.status === "running" && processes.isAlive(record.server))
      emit({ type: "loaded", spec: record.spec, reason: "já carregado por outra tela do sime" });
    else if (record?.status === "stopped" && previous?.startsWith("running"))
      emit({ type: "unloaded", modelId: record.modelId, reason: record.reason });
  }

  return {
    ensure,
    current,
    record: () => registry.readServer(kind),
    stopIfIdle,
    evict,
    releaseIfLast,
    observe,
  };
}
