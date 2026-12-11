import type { Key } from "ink";
import { useRef, useState } from "react";
import {
  deleteBackward,
  deleteForward,
  deleteToLineStart,
  EMPTY_INPUT,
  fromText,
  type InputBuffer,
  insertText,
  lineEnd,
  lineStart,
  moveLeft,
  moveRight,
  submittable,
} from "./input-buffer.ts";

type Options = Readonly<{ onSubmit: (line: string) => void; initial?: string }>;

/**
 * `typed`: mudou o texto (conta como digitação); `moved`: só o cursor andou; `submitted`:
 * Enter enviou; `ignored`: a tecla não é da entrada (Home e End no limite da linha caem aqui
 * e a tela usa para rolar a conversa).
 */
export type KeyOutcome = "typed" | "moved" | "submitted" | "ignored";

export type InputEditor = Readonly<{
  buffer: InputBuffer;
  handleKey: (input: string, key: Key) => KeyOutcome;
  /** Texto colado (entre os marcadores do terminal): entra como está, quebras incluídas. */
  paste: (text: string) => void;
  /** Põe texto antes do que já está escrito (mensagens que voltam da fila). */
  prepend: (text: string) => void;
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

  function submit(): KeyOutcome {
    const line = submittable(latest.current.text);
    if (line === null) return "ignored";
    sent.current.push(line);
    browsing.current = sent.current.length;
    setBuffer(EMPTY_INPUT);
    onSubmit(line);
    return "submitted";
  }

  function browse(step: number): KeyOutcome {
    const next = Math.min(Math.max(browsing.current + step, 0), sent.current.length);
    browsing.current = next;
    setBuffer(fromText(sent.current[next] ?? ""));
    return "moved";
  }

  function handleKey(input: string, key: Key): KeyOutcome {
    const current = latest.current;
    if (key.return) return submit();
    if (key.upArrow || key.downArrow) return browse(key.upArrow ? -1 : 1);
    if (key.leftArrow) return apply(moveLeft(current), "moved");
    if (key.rightArrow) return apply(moveRight(current), "moved");
    if (key.home) return apply(lineStart(current), "moved");
    if (key.end) return apply(lineEnd(current), "moved");
    if (key.backspace || key.delete) return apply(deleteBackward(current), "typed");
    if (key.ctrl && input === "d") return apply(deleteForward(current), "typed");
    if (key.ctrl && input === "u") return apply(deleteToLineStart(current), "typed");
    if (key.ctrl || key.meta || key.escape || key.tab || input === "") return "ignored";
    return apply(insertText(current, input), "typed");
  }

  return {
    buffer,
    handleKey,
    paste: (text) => void apply(insertText(latest.current, text), "typed"),
    prepend: (value) => {
      const text = latest.current.text === "" ? value : `${value} ${latest.current.text}`;
      setBuffer({ text, cursor: latest.current.cursor + text.length - latest.current.text.length });
    },
  };
}
