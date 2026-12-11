import { EventEmitter } from "node:events";

/** Saída sincronizada: o terminal mostra o quadro de uma vez, sem estados intermediários. */
const BEGIN_SYNC = "\x1b[?2026h";
const END_SYNC = "\x1b[?2026l";
const CLEAR_SCREEN = "\x1b[2J";
const RESET_STYLE = "\x1b[0m";
const ERASE_LINE_END = "\x1b[K";

export type TerminalOutput = Readonly<{
  write: (data: string) => unknown;
  columns?: number;
  rows?: number;
  on: (event: "resize", listener: () => void) => unknown;
  off: (event: "resize", listener: () => void) => unknown;
}>;

/**
 * Stdout que o Ink enxerga na tela cheia. Com `debug: true` o Ink escreve o quadro inteiro a
 * cada desenho, sem mover o cursor; aqui cada quadro vira só as linhas que mudaram, em
 * posição absoluta. Assim o spinner custa uma linha, não o retrato inteiro em truecolor, e o
 * quadro pode ocupar todas as linhas da janela sem rolar.
 */
export class FrameWriter extends EventEmitter {
  readonly isTTY = true;
  private previous: string[] = [];
  private needsClear = false;
  /** Fechado ao devolver a tela normal: quadro atrasado do Ink não pode cair nela. */
  private closed = false;
  private readonly onResize = () => {
    // Ao mudar de tamanho o terminal pode refazer as linhas: redesenha tudo do zero.
    this.previous = [];
    this.needsClear = true;
    this.emit("resize");
  };

  constructor(private readonly target: TerminalOutput) {
    super();
    target.on("resize", this.onResize);
  }

  get columns(): number | undefined {
    return this.target.columns;
  }

  get rows(): number | undefined {
    return this.target.rows;
  }

  /** Quadro do Ink (texto com `\n`); vazio ou OSC (cópia) passa direto. */
  write(data: string | Uint8Array, callback?: () => void): boolean {
    if (this.closed) {
      callback?.();
      return true;
    }
    if (typeof data !== "string" || data === "" || data.startsWith("\x1b]")) {
      if (data !== "")
        this.target.write(typeof data === "string" ? data : Buffer.from(data).toString());
      callback?.();
      return true;
    }
    const lines = data.split("\n");
    const limit = Math.min(Math.max(lines.length, this.previous.length), this.rows ?? lines.length);
    let out = "";
    for (let index = 0; index < limit; index += 1) {
      const line = lines[index] ?? "";
      if (!this.needsClear && line === this.previous[index]) continue;
      out += `\x1b[${index + 1};1H${line}${RESET_STYLE}${ERASE_LINE_END}`;
    }
    if (out !== "" || this.needsClear) {
      this.target.write(BEGIN_SYNC + (this.needsClear ? CLEAR_SCREEN : "") + out + END_SYNC);
    }
    this.needsClear = false;
    this.previous = lines;
    callback?.();
    return true;
  }

  close(): void {
    this.closed = true;
  }

  dispose(): void {
    this.closed = true;
    this.target.off("resize", this.onResize);
  }
}
