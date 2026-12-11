import type { Key } from "ink";

export type KeyEvent = Readonly<{ input: string; key: Key }>;

export const NO_KEY: Key = {
  upArrow: false,
  downArrow: false,
  leftArrow: false,
  rightArrow: false,
  pageDown: false,
  pageUp: false,
  home: false,
  end: false,
  return: false,
  escape: false,
  ctrl: false,
  shift: false,
  tab: false,
  backspace: false,
  delete: false,
  meta: false,
  super: false,
  hyper: false,
  capsLock: false,
  numLock: false,
};

// biome-ignore lint/suspicious/noControlCharactersInRegex: é exatamente o que se procura
const HAS_CONTROL = /[\x00-\x1f\x7f]/;
const CTRL_LETTER_OFFSET = 96;

function controlKey(char: string): KeyEvent | null {
  if (char === "\r" || char === "\n") return { input: "\r", key: { ...NO_KEY, return: true } };
  // O Ink chama o \x7f (Backspace na maioria dos terminais) de `delete`; o editor trata igual.
  if (char === "\x7f") return { input: "", key: { ...NO_KEY, delete: true } };
  if (char === "\b") return { input: "", key: { ...NO_KEY, backspace: true } };
  if (char === "\t") return { input: "\t", key: { ...NO_KEY, tab: true } };
  if (char === "\x1b") return { input: "", key: { ...NO_KEY, escape: true } };
  const code = char.charCodeAt(0);
  if (code >= 1 && code <= 26) {
    return {
      input: String.fromCharCode(code + CTRL_LETTER_OFFSET),
      key: { ...NO_KEY, ctrl: true },
    };
  }
  return null;
}

/**
 * O `useInput` do Ink 6.8 entrega um pedaço sem escape como um evento só: dois Backspaces
 * rápidos chegam como `"\x7f\x7f"` e nem um vira Backspace. Aqui o pedaço volta a ser uma
 * tecla por controle (texto comum continua junto) e controle sem atalho é descartado.
 */
export function splitKeyChunk(input: string, key: Key): KeyEvent[] {
  if (input.length <= 1 || !HAS_CONTROL.test(input)) return [{ input, key }];
  const events: KeyEvent[] = [];
  let text = "";
  for (const char of input.replace(/\r\n/g, "\r")) {
    if (!HAS_CONTROL.test(char)) {
      text += char;
      continue;
    }
    if (text !== "") events.push({ input: text, key: NO_KEY });
    text = "";
    const control = controlKey(char);
    if (control) events.push(control);
  }
  if (text !== "") events.push({ input: text, key: NO_KEY });
  return events;
}
