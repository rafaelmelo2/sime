import { type MouseEvent, splitMouseInput } from "./mouse.ts";

/**
 * O que chega do terminal, separado antes do Ink: mouse, texto colado (entre os marcadores
 * do bracketed paste) e o resto, que segue como teclado.
 */
export const PASTE_START = "\x1b[200~";
export const PASTE_END = "\x1b[201~";
/** Delete de verdade vira Ctrl+D: o Ink chama Backspace (\x7f) e Delete pelo mesmo nome. */
const DELETE_KEY = "\x1b[3~";
const FORWARD_DELETE = "\x04";

export type InputState = Readonly<{ pending: string; pasting: string | null }>;

export const INITIAL_INPUT_STATE: InputState = { pending: "", pasting: null };

export type InputSplit = Readonly<{
  state: InputState;
  mouse: readonly MouseEvent[];
  pastes: readonly string[];
  keys: string;
}>;

/** Fim de `data` que pode ser o começo de `marker` cortado entre dois pedaços. */
function partialSuffix(data: string, marker: string): number {
  for (let length = Math.min(marker.length - 1, data.length); length >= 3; length -= 1) {
    if (marker.startsWith(data.slice(-length))) return length;
  }
  return 0;
}

export function splitTerminalInput(state: InputState, chunk: string): InputSplit {
  let data = state.pending + chunk;
  let pasting = state.pasting;
  const mouse: MouseEvent[] = [];
  const pastes: string[] = [];
  let keys = "";
  let pending = "";
  while (data !== "") {
    if (pasting !== null) {
      const end = data.indexOf(PASTE_END);
      if (end < 0) {
        const keep = partialSuffix(data, PASTE_END);
        pasting += data.slice(0, data.length - keep);
        pending = data.slice(data.length - keep);
        break;
      }
      pastes.push(pasting + data.slice(0, end));
      pasting = null;
      data = data.slice(end + PASTE_END.length);
      continue;
    }
    const start = data.indexOf(PASTE_START);
    const before = start < 0 ? data : data.slice(0, start);
    const keep = start < 0 ? partialSuffix(before, PASTE_START) : 0;
    const split = splitMouseInput("", before.slice(0, before.length - keep));
    mouse.push(...split.events);
    keys += split.rest.replaceAll(DELETE_KEY, FORWARD_DELETE);
    if (start < 0) {
      pending = split.pending + before.slice(before.length - keep);
      break;
    }
    pasting = "";
    data = data.slice(start + PASTE_START.length);
  }
  return { state: { pending, pasting }, mouse, pastes, keys };
}
