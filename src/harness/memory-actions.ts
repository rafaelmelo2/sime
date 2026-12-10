import type { EventBus } from "../events/bus.ts";
import type { MemoryAction } from "../events/types.ts";
import type { MemoryKind, MemoryRecord, MemoryStatus, MemoryStore } from "../memory/types.ts";

export type MemoryActions = Readonly<{
  list: () => readonly MemoryRecord[];
  add: (text: string, kind: MemoryKind) => MemoryRecord | null;
  setStatus: (id: number, status: MemoryStatus) => MemoryRecord | null;
  edit: (id: number, text: string) => MemoryRecord | null;
  forget: (id: number) => boolean;
}>;

type MemoryActionsOptions = Readonly<{
  memory?: MemoryStore;
  workspace: string;
  getSessionId: () => string;
  bus: EventBus;
}>;

/** Ações do usuário sobre as memórias. Falhas viram evento `status`; nada lança para a interface. */
export function createMemoryActions(options: MemoryActionsOptions): MemoryActions {
  const { memory, bus } = options;

  function attempt<T>(
    action: MemoryAction,
    id: (result: T) => number,
    run: (store: MemoryStore) => T,
  ): T | null {
    if (!memory) {
      bus.emit({ type: "status", message: "A memória não está ativa nesta sessão." });
      return null;
    }
    try {
      const result = run(memory);
      bus.emit({ type: "memory.updated", action, id: id(result) });
      return result;
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      bus.emit({ type: "status", message: `Memória: ${reason}` });
      return null;
    }
  }

  const byRecord = (record: MemoryRecord): number => record.id;

  return {
    list: () => memory?.list({ workspace: options.workspace, includeStale: true }) ?? [],
    // Veio do usuário, então já nasce confirmada (SPEC §8).
    add: (text, kind) =>
      attempt("added", byRecord, (store) =>
        store.add({
          scope: "workspace",
          workspace: options.workspace,
          kind,
          status: "confirmed",
          text,
          source: options.getSessionId(),
        }),
      ),
    setStatus: (id, status) =>
      attempt("updated", byRecord, (store) => store.updateStatus(id, status)),
    edit: (id, text) => attempt("updated", byRecord, (store) => store.updateText(id, text)),
    forget: (id) =>
      attempt(
        "removed",
        () => id,
        (store) => {
          store.remove(id);
          return true;
        },
      ) !== null,
  };
}
