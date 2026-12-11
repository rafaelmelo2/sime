import { Box, Text, useInput } from "ink";
import { type ReactNode, useRef, useState } from "react";
import { ACCENT_COLOR } from "./theme.ts";

const PLACEHOLDER = "Pergunte ou peça algo…";

type InputLineProps = Readonly<{ isActive: boolean; onSubmit: (line: string) => void }>;

/** Linha de edição mínima: sem cursor móvel, só anexar, apagar e navegar pelo histórico. */
export function InputLine({ isActive, onSubmit }: InputLineProps): ReactNode {
  const [text, setText] = useState("");
  const sent = useRef<string[]>([]);
  const cursor = useRef(0);

  function submit(): void {
    const line = text.trim();
    if (line === "") return;
    sent.current.push(line);
    cursor.current = sent.current.length;
    setText("");
    onSubmit(line);
  }

  function browse(step: number): void {
    const next = Math.min(Math.max(cursor.current + step, 0), sent.current.length);
    cursor.current = next;
    setText(sent.current[next] ?? "");
  }

  useInput(
    (input, key) => {
      if (key.return) return submit();
      if (key.upArrow) return browse(-1);
      if (key.downArrow) return browse(1);
      if (key.backspace || key.delete) return setText((current) => current.slice(0, -1));
      if (key.ctrl || key.meta || key.escape || key.tab || input === "") return;
      setText((current) => current + input);
    },
    { isActive },
  );

  return (
    <Box borderStyle="round" borderColor={isActive ? ACCENT_COLOR : "gray"} paddingX={1}>
      <Text color={ACCENT_COLOR}>{"› "}</Text>
      <Text>{text}</Text>
      <Text inverse> </Text>
      {text === "" && <Text dimColor>{PLACEHOLDER}</Text>}
    </Box>
  );
}
