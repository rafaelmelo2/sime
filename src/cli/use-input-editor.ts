import type { Key } from "ink";
import { useRef, useState } from "react";
import {
  deleteBackward,
  deleteForward,
  deleteToLineStart,
  deleteWordBackward,
  EMPTY_INPUT,
  fromText,
  type InputBuffer,
  insertText,
  lineEnd,
  lineStart,
  moveLeft,
  moveLine,
  moveRight,
  submittable,
} from "./input-buffer.ts";

/** `now`: Ctrl+Enter, "enviar agora" (interrompe o turno em andamento). */
type Options = Readonly<{ onSubmit: (line: string, now: boolean) => void; initial?: string }>;

/**
 * `typed`: mudou o texto (conta como digitação); `moved`: só o cursor andou; `submitted`:
 * Enter enviou; `ignored`: a tecla não é da entrada (Home e End no limite da linha caem aqui
 * e a tela usa para rolar a conversa).
 */
export type KeyOutcome = "typed" | "moved" | "submitted" | "send-now" | "ignored";

export type InputEditor = Readonly<{
  buffer: InputBuffer;
  handleKey: (input: string, key: Key) => KeyOutcome;
  /** Texto colado (entre os marcadores do terminal): entra como está, quebras incluídas. */
  paste: (text: string) => void;
  /** Põe texto antes do que já está escrito (mensagens que voltam da fila). */
  prepend: (text: string) => void;
  /** Troca a entrada inteira (Tab da paleta); o cursor vai para o fim. */
  replace: (text: string) => void;
  /** Esvazia a entrada (a paleta rodou o comando). */
  clear: () => void;
}>;

/** Entrada com cursor: ← →, Home e End da linha, Backspace e Ctrl+D (Delete) no cursor. */
export function useInputEditor({ onSubmit, initial = "" }: Options): InputEditor {
  const [buffer, setBufferState] = useState(() => fromText(initial));
  // A entrada vive também numa ref: duas teclas seguidas não podem ler um valor velho.
  const latest = useRef(buffer);
  const setBuffer = (next: InputBuffer) => {
    latest.current = next;
    setBufferState(next);
  };
  const sent = useRef<string[]>([]);
  const browsing = useRef(0);

  function apply(next: InputBuffer, outcome: KeyOutcome): KeyOutcome {
    const changed = next.text !== latest.current.text;
    const moved = next.cursor !== latest.current.cursor;
    setBuffer(next);
    if (outcome === "typed") return changed ? "typed" : moved ? "moved" : "ignored";
    return moved || changed ? outcome : "ignored";
  }

  function submit(now: boolean): KeyOutcome {
    const line = submittable(latest.current.text);
    if (line === null) {
      // Ctrl+Enter com a entrada vazia ainda vale: manda a fila sair agora.
      if (now) onSubmit("", true);
      return now ? "send-now" : "ignored";
    }
    sent.current.push(line);
    browsing.current = sent.current.length;
    setBuffer(EMPTY_INPUT);
    onSubmit(line, now);
    return now ? "send-now" : "submitted";
  }

  /** "\" logo antes do cursor + Enter vira quebra de linha (funciona em qualquer terminal). */
  function continuesLine(current: InputBuffer): boolean {
    return current.cursor > 0 && current.text[current.cursor - 1] === "\\";
  }

  function browse(step: number): KeyOutcome {
    const next = Math.min(Math.max(browsing.current + step, 0), sent.current.length);
    browsing.current = next;
    setBuffer(fromText(sent.current[next] ?? ""));
    return "moved";
  }

  function handleKey(input: string, key: Key): KeyOutcome {
    const current = latest.current;
    if (key.return) {
      // Shift+Enter (protocolo de teclado do kitty) e Alt+Enter: nova linha; Ctrl+Enter: agora.
      if (key.shift || key.meta) return apply(insertText(current, "\n"), "typed");
      if (key.ctrl) return submit(true);
      if (continuesLine(current)) {
        const text = `${current.text.slice(0, current.cursor - 1)}\n${current.text.slice(current.cursor)}`;
        return apply({ text, cursor: current.cursor }, "typed");
      }
      return submit(false);
    }
    if (key.upArrow || key.downArrow) {
      const moved = moveLine(current, key.upArrow ? -1 : 1);
      return moved ? apply(moved, "moved") : browse(key.upArrow ? -1 : 1);
    }
    // Ctrl+Backspace (\x08 no Windows Terminal; CSI 127;5u no protocolo do kitty), Alt+Backspace
    // e Ctrl+W apagam a palavra; o Backspace comum (\x7f) chega como `delete` e apaga 1 caractere.
    const deletesWord =
      key.backspace || (key.ctrl && input === "w") || (key.delete && (key.ctrl || key.meta));
    if (deletesWord) return apply(deleteWordBackward(current), "typed");
    if (key.leftArrow) return apply(moveLeft(current), "moved");
    if (key.rightArrow) return apply(moveRight(current), "moved");
    if (key.home) return apply(lineStart(current), "moved");
    if (key.end) return apply(lineEnd(current), "moved");
    if (key.delete) return apply(deleteBackward(current), "typed");
    if (key.ctrl && input === "d") return apply(deleteForward(current), "typed");
    if (key.ctrl && input === "u") return apply(deleteToLineStart(current), "typed");
    if (key.ctrl || key.meta || key.escape || key.tab || input === "") return "ignored";
    return apply(insertText(current, input), "typed");
  }

  return {
    buffer,
    handleKey,
    paste: (text) => void apply(insertText(latest.current, text), "typed"),
    replace: (text) => setBuffer(fromText(text)),
    clear: () => setBuffer(EMPTY_INPUT),
    prepend: (value) => {
      const text = latest.current.text === "" ? value : `${value} ${latest.current.text}`;
      setBuffer({ text, cursor: latest.current.cursor + text.length - latest.current.text.length });
    },
  };
}
