import type { LeaseRecord, RunRegistry } from "./run-registry.ts";

/** Escrever a atividade de digitação mais que uma vez por segundo não muda nada para o relógio de 30 s. */
const TOUCH_WRITE_INTERVAL_MS = 1000;

/**
 * Lease desta instância do sime (ADR 0008): prova que ela está viva, guarda a última
 * atividade e marca lote de embedding em andamento. O arquivo some no `close()`; depois
 * disso as mudanças ficam só na memória, para nada recriar a lease de quem já saiu.
 */
export type InstanceLease = Readonly<{
  pid: number;
  /** Marca um lote de embedding em andamento; a função devolvida desmarca. */
  holdEmbedding: () => () => void;
  /** Marca um turno do chat em andamento (desde a busca de contexto); a função devolvida desmarca. */
  holdChatTurn: () => () => void;
  /** Atividade do chat ou da pessoa digitando: zera o relógio de ociosidade. */
  touchChat: () => void;
  touchEmbedding: () => void;
  chatActivityAt: () => number;
  /** Grava o que ficou pendente do limite de escrita. */
  flush: () => void;
  close: () => void;
}>;

export function createInstanceLease(registry: RunRegistry, now: () => number): InstanceLease {
  const self = registry.processes.self;
  const startedAt = now();
  let record: LeaseRecord = {
    pid: self.pid,
    startTicks: self.startTicks,
    embeddingBusy: false,
    chatTurnBusy: false,
    chatActivityAt: startedAt,
    embeddingActivityAt: startedAt,
  };
  let embeddingHolds = 0;
  let chatTurnHolds = 0;
  let closed = false;
  let dirty = false;
  let lastWriteAt = 0;

  function write(): void {
    dirty = false;
    if (closed) return;
    lastWriteAt = now();
    registry.writeLease(record);
  }

  function update(patch: Partial<LeaseRecord>, throttle = false): void {
    record = { ...record, ...patch };
    if (throttle && now() - lastWriteAt < TOUCH_WRITE_INTERVAL_MS) {
      dirty = true;
      return;
    }
    write();
  }

  write();
  return {
    pid: self.pid,
    holdEmbedding: () => {
      embeddingHolds++;
      if (embeddingHolds === 1) update({ embeddingBusy: true });
      let released = false;
      return () => {
        if (released) return;
        released = true;
        embeddingHolds--;
        if (embeddingHolds === 0) update({ embeddingBusy: false, embeddingActivityAt: now() });
      };
    },
    holdChatTurn: () => {
      chatTurnHolds++;
      if (chatTurnHolds === 1) update({ chatTurnBusy: true, chatActivityAt: now() });
      let released = false;
      return () => {
        if (released) return;
        released = true;
        chatTurnHolds--;
        if (chatTurnHolds === 0) update({ chatTurnBusy: false, chatActivityAt: now() });
      };
    },
    touchChat: () => update({ chatActivityAt: now() }, true),
    touchEmbedding: () => update({ embeddingActivityAt: now() }, true),
    chatActivityAt: () => record.chatActivityAt,
    flush: () => {
      if (dirty) write();
    },
    close: () => {
      closed = true;
      registry.removeLease(self.pid);
    },
  };
}
