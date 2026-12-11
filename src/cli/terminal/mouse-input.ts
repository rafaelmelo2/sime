import { EventEmitter } from "node:events";
import type { MouseEvent } from "./mouse.ts";
import { INITIAL_INPUT_STATE, splitTerminalInput } from "./terminal-input.ts";

export type MouseListener = (event: MouseEvent) => void;

export type PasteListener = (text: string) => void;

/** Fonte de mouse e de texto colado para a tela; testes usam uma falsa. */
export type MouseSource = Readonly<{
  onMouse: (listener: MouseListener) => () => void;
  onPaste?: (listener: PasteListener) => () => void;
}>;

export type MouseInput = MouseSource &
  Readonly<{
    /** Stdin que o Ink lê: o mesmo do terminal, já sem as sequências de mouse. */
    stdin: NodeJS.ReadStream;
    dispose: () => void;
  }>;

type TtySource = NodeJS.ReadStream & { setRawMode?: (mode: boolean) => unknown };

/**
 * Stdin intermediário entre o terminal e o Ink. O Ink só usa `isTTY`, `setEncoding`,
 * `setRawMode`, `ref`, `unref`, o evento `readable` e `read()`; o resto não é necessário.
 */
class FilteredStdin extends EventEmitter {
  readonly isTTY = true;
  private readonly queue: string[] = [];

  constructor(private readonly source: TtySource) {
    super();
  }

  push(text: string): void {
    this.queue.push(text);
    this.emit("readable");
  }

  read(): string | null {
    return this.queue.shift() ?? null;
  }

  setEncoding(): this {
    return this;
  }

  setRawMode(mode: boolean): this {
    this.source.setRawMode?.(mode);
    return this;
  }

  ref(): this {
    this.source.ref();
    return this;
  }

  unref(): this {
    this.source.unref();
    return this;
  }
}

export function createMouseInput(source: NodeJS.ReadStream): MouseInput {
  const listeners = new Set<MouseListener>();
  const pasteListeners = new Set<PasteListener>();
  const filtered = new FilteredStdin(source);
  let state = INITIAL_INPUT_STATE;
  const onData = (chunk: Buffer | string) => {
    const split = splitTerminalInput(state, chunk.toString());
    state = split.state;
    for (const event of split.mouse) for (const listener of listeners) listener(event);
    for (const text of split.pastes) for (const listener of pasteListeners) listener(text);
    if (split.keys !== "") filtered.push(split.keys);
  };
  source.setEncoding("utf8");
  source.on("data", onData);
  return {
    stdin: filtered as unknown as NodeJS.ReadStream,
    onMouse: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    onPaste: (listener) => {
      pasteListeners.add(listener);
      return () => pasteListeners.delete(listener);
    },
    dispose: () => {
      source.off("data", onData);
      source.pause();
      listeners.clear();
      pasteListeners.clear();
    },
  };
}
