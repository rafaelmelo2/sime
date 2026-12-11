import type { QueueTicket, RunRegistry } from "./run-registry.ts";

const POLL_MS = 250;

export class QueueCancelledError extends Error {
  constructor() {
    super("Turno cancelado enquanto esperava na fila do modelo local");
    this.name = "QueueCancelledError";
  }
}

export type TurnQueueOptions = Readonly<{
  registry: RunRegistry;
  /** Quantos turnos o servidor atende ao mesmo tempo agora (`-np` do servidor carregado). */
  slots: () => number;
  /** Posição na fila, contando quem está sendo atendido (2 = há um à frente). */
  onWait: (position: number) => void;
  pollMs?: number;
}>;

export type TurnQueue = Readonly<{
  /** Entra na fila e espera a vez; a função devolvida sai. Aninhado na mesma instância divide o ticket. */
  enter: (signal?: AbortSignal) => Promise<() => void>;
  /**
   * Devolve o ticket sem sair do turno (aprovação humana, espera por troca de modelo);
   * a função devolvida pega um ticket novo no fim da fila e espera a vez de novo.
   */
  pause: () => (signal?: AbortSignal) => Promise<void>;
  /** Outras instâncias sendo atendidas agora (não as que esperam). */
  othersActive: () => number;
  /** Há alguém na fila ou sendo atendido, de qualquer instância. */
  anyTicket: () => boolean;
}>;

/** Espera `promise`, mas cada chamador desiste pelo próprio sinal sem afetar os outros. */
function untilAborted<T>(promise: Promise<T>, signal: AbortSignal | undefined): Promise<T> {
  if (!signal) return promise;
  if (signal.aborted) return Promise.reject(new QueueCancelledError());
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(new QueueCancelledError());
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener("abort", onAbort));
  });
}

/**
 * Fila justa entre as telas do sime (ADR 0008): um ticket por turno, numerado sob trava em
 * `run/queue`. O turno inteiro fica com o servidor para não perder o cache do prompt.
 */
export function createTurnQueue(options: TurnQueueOptions): TurnQueue {
  const { registry } = options;
  const pollMs = options.pollMs ?? POLL_MS;
  let holders = 0;
  /** `name` aparece quando o ticket já foi criado: assim a saída o apaga na hora. */
  type OwnTicket = { promise: Promise<QueueTicket>; name?: QueueTicket };
  let ticket: OwnTicket | undefined;
  let admitted: Promise<void> | undefined;

  /** Espera a vez do ticket; termina quieto se ele foi devolvido ou abandonado. */
  async function waitTurn(own: OwnTicket): Promise<void> {
    const mine = await own.promise;
    let lastPosition = -1;
    for (;;) {
      if (ticket !== own) return;
      const position = registry.queuePosition(mine);
      if (position === -1)
        throw new Error("Ticket da fila do modelo sumiu; esperado que existisse");
      if (position < options.slots()) return;
      if (position !== lastPosition) options.onWait(position + 1);
      lastPosition = position;
      await Bun.sleep(pollMs);
    }
  }

  function takeTicket(): Promise<void> {
    const own: OwnTicket = { promise: registry.enqueue() };
    own.promise
      .then((name) => {
        own.name = name;
        // Abandonado antes de existir: apaga assim que nasce.
        if (ticket !== own) registry.dequeue(name);
      })
      .catch(() => undefined);
    ticket = own;
    admitted = waitTurn(own);
    // O erro chega a quem espera por `admitted`; aqui só evita rejeição sem dono.
    admitted.catch(() => undefined);
    return admitted;
  }

  function dropTicket(): void {
    const own = ticket;
    ticket = undefined;
    admitted = undefined;
    if (own?.name) registry.dequeue(own.name);
  }

  function leave(): void {
    holders--;
    if (holders === 0) dropTicket();
  }

  async function enter(signal?: AbortSignal): Promise<() => void> {
    holders++;
    try {
      await untilAborted(admitted ?? takeTicket(), signal);
    } catch (error) {
      leave();
      throw error;
    }
    let left = false;
    return () => {
      if (left) return;
      left = true;
      leave();
    };
  }

  function pause(): (signal?: AbortSignal) => Promise<void> {
    if (!ticket) return async () => {};
    dropTicket();
    return async (signal) => {
      if (holders === 0) return;
      await untilAborted(admitted ?? takeTicket(), signal);
    };
  }

  return {
    enter,
    pause,
    othersActive: () =>
      registry
        .tickets()
        .slice(0, options.slots())
        .filter((entry) => !entry.own).length,
    anyTicket: () => registry.tickets().length > 0,
  };
}
