import { describe, expect, test } from "bun:test";
import {
  ENTER_ALT_SCREEN,
  enterFullScreen,
  HIDE_CURSOR,
  KITTY_KEYS_OFF,
  KITTY_KEYS_ON,
  LEAVE_ALT_SCREEN,
  MOUSE_OFF,
  MOUSE_ON,
  PASTE_OFF,
  PASTE_ON,
} from "../../src/cli/terminal/screen-mode.ts";

function fakeProcess() {
  const listeners = new Map<string, Set<() => void>>();
  return {
    listeners,
    on: (event: string, listener: () => void) => {
      if (!listeners.has(event)) listeners.set(event, new Set());
      listeners.get(event)?.add(listener);
    },
    off: (event: string, listener: () => void) => listeners.get(event)?.delete(listener),
    fire: (event: string) => {
      for (const listener of [...(listeners.get(event) ?? [])]) listener();
    },
  };
}

describe("tela cheia", () => {
  test("entra com mouse e sai uma vez só, por sinal ou pelo fim normal", () => {
    const written: string[] = [];
    const proc = fakeProcess();
    let restored = 0;
    const restore = enterFullScreen({ write: (text) => written.push(text) }, proc, () => {
      restored += 1;
    });
    expect(written[0]).toBe(ENTER_ALT_SCREEN + MOUSE_ON + PASTE_ON + KITTY_KEYS_ON + HIDE_CURSOR);
    proc.fire("SIGTERM");
    restore();
    proc.fire("exit");
    expect(restored).toBe(1);
    expect(written).toHaveLength(2);
    expect(written[1]?.startsWith(KITTY_KEYS_OFF + PASTE_OFF + MOUSE_OFF + LEAVE_ALT_SCREEN)).toBe(
      true,
    );
    expect([...proc.listeners.values()].every((set) => set.size === 0)).toBe(true);
  });
});
