import { Box, useApp, useInput } from "ink";
import { type ReactNode, useEffect, useRef, useState } from "react";
import type { SimeEvent } from "../events/types.ts";
import type { Harness } from "../harness/types.ts";
import { App } from "./App.tsx";
import { splitKeyChunk } from "./key-chunks.ts";
import { bottomRows } from "./layout/bottom-rows.ts";
import { EMPTY_ROW } from "./layout/rows.ts";
import { RowLine } from "./row-line.tsx";
import type { MouseSource } from "./terminal/mouse-input.ts";
import { spinnerFrame, useClock } from "./use-clock.ts";
import { useInputEditor } from "./use-input-editor.ts";
import { useTerminalSize } from "./use-terminal-size.ts";

/** O que a tela precisa para abrir de fato: o harness e o estado de antes de assinar. */
export type ChatBoot = Readonly<{ harness: Harness; initialEvents: readonly SimeEvent[] }>;

type RootProps = Readonly<{
  start: () => Promise<ChatBoot>;
  mouse?: MouseSource;
  /** Ctrl+C duas vezes enquanto abre: não há harness para desligar, quem encerra é o processo. */
  onAbort: () => void;
}>;

const ABORT_WINDOW_MS = 2000;

/**
 * A tela abre na hora, com "Iniciando…" na linha de atividade, enquanto o modelo e o índice
 * sobem. O que a pessoa digita nesse meio tempo fica na entrada; Enter só vale depois.
 */
export function ChatRoot({ start, mouse, onAbort }: RootProps): ReactNode {
  const { exit } = useApp();
  const [boot, setBoot] = useState<{ ready: ChatBoot; typed: string } | null>(null);
  const startedAt = useRef(Date.now());
  const typed = useRef("");
  useEffect(() => {
    start().then(
      (ready) => setBoot({ ready, typed: typed.current }),
      (error: unknown) => exit(error instanceof Error ? error : new Error(String(error))),
    );
  }, [start, exit]);
  if (boot) {
    const { harness, initialEvents } = boot.ready;
    return (
      <App
        harness={harness}
        mouse={mouse}
        initialEvents={initialEvents}
        initialInput={boot.typed}
      />
    );
  }
  return (
    <BootScreen
      startedAt={startedAt.current}
      mouse={mouse}
      onAbort={onAbort}
      onTyped={(text) => {
        typed.current = text;
      }}
    />
  );
}

type BootProps = Readonly<{
  startedAt: number;
  mouse?: MouseSource;
  onAbort: () => void;
  onTyped: (text: string) => void;
}>;

function BootScreen({ startedAt, mouse, onAbort, onTyped }: BootProps): ReactNode {
  const { columns, rows } = useTerminalSize();
  const now = useClock(true);
  const armedUntil = useRef(0);
  const [warning, setWarning] = useState(false);
  const editor = useInputEditor({ onSubmit: () => {} });
  onTyped(editor.buffer.text);
  useEffect(() => mouse?.onPaste?.((text) => editor.paste(text)), [mouse, editor.paste]);
  useInput((input, key) => {
    for (const event of splitKeyChunk(input, key)) {
      if (event.key.ctrl && event.input === "c") {
        if (Date.now() < armedUntil.current) return onAbort();
        armedUntil.current = Date.now() + ABORT_WINDOW_MS;
        setWarning(true);
        continue;
      }
      // Enter ainda não envia: o texto espera a tela abrir.
      if (!event.key.return) editor.handleKey(event.input, event.key);
    }
  });
  const seconds = Math.max(0, Math.floor((now - startedAt) / 1000));
  const bottom = bottomRows({
    columns,
    activity: { text: `Iniciando o modelo e o índice · ${seconds}s`, isWaitingForPerson: false },
    spinnerGlyph: spinnerFrame(now),
    reasoning: [],
    queued: [],
    input: editor.buffer,
    placeholder: "Pode ir escrevendo; Enter vale quando abrir",
    approval: null,
    footer: {
      left: "sime",
      right: warning && now < armedUntil.current ? "Ctrl+C de novo para sair" : "Abrindo…",
      isFlash: warning && now < armedUntil.current,
    },
  });
  const height = Math.max(bottom.length, rows);
  const filler = Array.from({ length: height - bottom.length }, () => EMPTY_ROW);
  return (
    <Box flexDirection="column" height={height} overflow="hidden">
      {[...filler, ...bottom].map((row, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: cada posição da tela é um espaço fixo
        <RowLine key={index} row={row} columns={columns} highlight={null} />
      ))}
    </Box>
  );
}
