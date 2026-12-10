import type { SimeEvent, SimeEventType } from "./types.ts";

export type EventListener<T extends SimeEventType> = (
  event: Extract<SimeEvent, { type: T }>,
) => void;
export type AnyEventListener = (event: SimeEvent) => void;

export type EventBus = Readonly<{
  emit: (event: SimeEvent) => void;
  on: <T extends SimeEventType>(type: T, listener: EventListener<T>) => () => void;
  onAny: (listener: AnyEventListener) => () => void;
}>;

/** Barramento síncrono: quem escuta recebe na ordem de emissão, sem fila. */
export function createEventBus(): EventBus {
  const anyListeners = new Set<AnyEventListener>();
  const typedListeners = new Map<SimeEventType, Set<AnyEventListener>>();

  function emit(event: SimeEvent): void {
    for (const listener of typedListeners.get(event.type) ?? []) listener(event);
    for (const listener of anyListeners) listener(event);
  }

  function on<T extends SimeEventType>(type: T, listener: EventListener<T>): () => void {
    const listeners = typedListeners.get(type) ?? new Set<AnyEventListener>();
    typedListeners.set(type, listeners);
    const wrapped = listener as AnyEventListener;
    listeners.add(wrapped);
    return () => listeners.delete(wrapped);
  }

  function onAny(listener: AnyEventListener): () => void {
    anyListeners.add(listener);
    return () => anyListeners.delete(listener);
  }

  return { emit, on, onAny };
}
