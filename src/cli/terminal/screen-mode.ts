/** Sequências da tela alternativa e do mouse (xterm), e a garantia de devolver o terminal. */
export const ENTER_ALT_SCREEN = "\x1b[?1049h\x1b[2J\x1b[H";
export const LEAVE_ALT_SCREEN = "\x1b[?1049l";
/** 1000 = clique, 1002 = arrastar com botão apertado, 1006 = coordenadas SGR. */
export const MOUSE_ON = "\x1b[?1000h\x1b[?1002h\x1b[?1006h";
export const MOUSE_OFF = "\x1b[?1006l\x1b[?1002l\x1b[?1000l";
export const SHOW_CURSOR = "\x1b[?25h";
export const HIDE_CURSOR = "\x1b[?25l";
/** Colar entre colchetes: o terminal marca o texto colado com ESC[200~ e ESC[201~. */
export const PASTE_ON = "\x1b[?2004h";
export const PASTE_OFF = "\x1b[?2004l";
/**
 * Protocolo de teclado do kitty, nível 1 (desambiguar): Shift+Enter e Ctrl+Enter chegam como
 * CSI 13;2u e CSI 13;5u em vez do mesmo \r. Terminal que não conhece ignora. `<u` desempilha.
 */
export const KITTY_KEYS_ON = "\x1b[>1u";
export const KITTY_KEYS_OFF = "\x1b[<u";

const RESTORE_SIGNALS = ["SIGINT", "SIGTERM", "SIGHUP"] as const;

type Writable = Readonly<{ write: (text: string) => unknown }>;
type ProcessLike = Readonly<{
  on: (event: string, listener: () => void) => unknown;
  off: (event: string, listener: () => void) => unknown;
}>;

/**
 * Entra na tela cheia com mouse e devolve `restore`, que pode ser chamado várias vezes.
 * O terminal volta ao normal também na saída do processo e nos sinais; quem encerra de fato
 * o processo no sinal é o `startChat`, que já escuta os mesmos sinais.
 */
export function enterFullScreen(
  stdout: Writable,
  proc: ProcessLike = process,
  onRestore: () => void = () => {},
): () => void {
  let restored = false;
  const restore = () => {
    if (restored) return;
    restored = true;
    // Antes de sair da tela alternativa: quem desenha (o FrameWriter) para de escrever, senão um
    // quadro atrasado cai em posição absoluta na tela normal e apaga o que o shell mostrava.
    onRestore();
    stdout.write(KITTY_KEYS_OFF + PASTE_OFF + MOUSE_OFF + LEAVE_ALT_SCREEN + SHOW_CURSOR);
    proc.off("exit", restore);
    for (const signal of RESTORE_SIGNALS) proc.off(signal, restore);
  };
  stdout.write(ENTER_ALT_SCREEN + MOUSE_ON + PASTE_ON + KITTY_KEYS_ON + HIDE_CURSOR);
  proc.on("exit", restore);
  for (const signal of RESTORE_SIGNALS) proc.on(signal, restore);
  return restore;
}
