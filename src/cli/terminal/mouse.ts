/**
 * Parser do mouse no modo SGR (1006): `ESC [ < botão ; coluna ; linha (M|m)`.
 * M = apertou ou arrastou, m = soltou. Bit 32 = movimento, bit 64 = roda.
 */
export type MouseAction = "press" | "drag" | "release" | "wheel-up" | "wheel-down";
export type MouseButton = "left" | "middle" | "right" | "none";

export type MouseEvent = Readonly<{
  action: MouseAction;
  button: MouseButton;
  /** Coluna e linha a partir de 0. */
  x: number;
  y: number;
  shift: boolean;
}>;

// biome-ignore lint/suspicious/noControlCharactersInRegex: a sequência do terminal começa com ESC
const SGR_PATTERN = /\x1b\[<(\d+);(\d+);(\d+)([Mm])/g;
// biome-ignore lint/suspicious/noControlCharactersInRegex: idem
const PARTIAL_PATTERN = /\x1b\[<[\d;]*$/;

const BUTTONS: readonly MouseButton[] = ["left", "middle", "right", "none"];
const MOTION_BIT = 32;
const WHEEL_BIT = 64;
const SHIFT_BIT = 4;

export function decodeMouse(code: number, x: number, y: number, final: string): MouseEvent {
  const position = {
    x: Math.max(0, x - 1),
    y: Math.max(0, y - 1),
    shift: (code & SHIFT_BIT) !== 0,
  };
  if ((code & WHEEL_BIT) !== 0) {
    const action = (code & 1) === 0 ? "wheel-up" : "wheel-down";
    return { action, button: "none", ...position };
  }
  const button = BUTTONS[code & 3] ?? "none";
  if (final === "m") return { action: "release", button, ...position };
  return { action: (code & MOTION_BIT) !== 0 ? "drag" : "press", button, ...position };
}

export type MouseSplit = Readonly<{
  events: readonly MouseEvent[];
  /** O que sobra para o teclado (o Ink). */
  rest: string;
  /** Começo de sequência de mouse cortado no fim do pedaço; vai na frente do próximo. */
  pending: string;
}>;

/** Tira as sequências de mouse do que chegou no stdin, para não virarem texto na entrada. */
export function splitMouseInput(pending: string, chunk: string): MouseSplit {
  const data = pending + chunk;
  const events: MouseEvent[] = [];
  const rest = data.replace(SGR_PATTERN, (_match, code: string, x: string, y: string, final) => {
    events.push(decodeMouse(Number(code), Number(x), Number(y), String(final)));
    return "";
  });
  const partial = PARTIAL_PATTERN.exec(rest);
  if (!partial) return { events, rest, pending: "" };
  return { events, rest: rest.slice(0, partial.index), pending: partial[0] };
}
