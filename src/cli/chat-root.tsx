import { Box, useApp, useInput } from "ink";
import { type ReactNode, useEffect, useRef, useState } from "react";
import type { SimeEvent } from "../events/types.ts";
import type { Harness } from "../harness/types.ts";
import { App } from "./App.tsx";
import { splitKeyChunk } from "./key-chunks.ts";
import { launchOptions } from "./launch.ts";
import { bottomRows } from "./layout/bottom-rows.ts";
import { EMPTY_ROW } from "./layout/rows.ts";
import { RowLine } from "./row-line.tsx";
import type { MouseSource } from "./terminal/mouse-input.ts";
import { spinnerFrame, useClock } from "./use-clock.ts";
import { useInputEditor } from "./use-input-editor.ts";
import { useTerminalSize } from "./use-terminal-size.ts";

/** O que a tela precisa para abrir de fato: o harness e o estado de antes de assinar. */
export type ChatBoot = Readonly<{ harness: Harness; initialEvents: readonly SimeEvent[] }>;

type RootProps = Readonly<{ start: () => Promise<ChatBoot>; mouse?: MouseSource }>;

const ABORT_WINDOW_MS = 2000;

/** O que a pessoa deixou na abertura: texto na entrada e mensagens já enviadas (na fila). */
type Typed = { text: string; queued: string[] };

/**
 * A tela abre na hora, com "Iniciando…" na linha de atividade, enquanto o modelo e o índice
 * sobem. O que se digita fica na entrada; Enter põe a mensagem na fila, que sai quando abrir.
 * Ctrl+C duas vezes sai na hora, sem esperar a abertura: a saída do `startChat` cancela a carga
 * e entrega os servidores ao processo de saída (ADR 0008), então nada fica ligado sem dono.
 */
export function ChatRoot({ start, mouse }: RootProps): ReactNode {
  const { exit } = useApp();
  const [boot, setBoot] = useState<{ ready: ChatBoot; typed: Typed } | null>(null);
  const [aborting, setAborting] = useState(false);
  const abortRef = useRef(false);
  const startedAt = useRef(Date.now());
  const typed = useRef<Typed>({ text: "", queued: [] });
  useEffect(() => {
    start().then(
      (ready) => {
        if (!abortRef.current) return setBoot({ ready, typed: typed.current });
        void ready.harness.shutdown().finally(() => exit());
      },
      (error: unknown) => {
        if (abortRef.current) return exit();
        exit(error instanceof Error ? error : new Error(String(error)));
      },
    );
  }, [start, exit]);
  if (boot) {
    const { harness, initialEvents } = boot.ready;
    return (
      <App
        harness={harness}
        mouse={mouse}
        initialEvents={initialEvents}
        initialInput={boot.typed.text}
        initialQueue={boot.typed.queued}
        {...launchOptions()}
      />
    );
  }
  return (
    <BootScreen
      startedAt={startedAt.current}
      mouse={mouse}
      aborting={aborting}
      onAbort={() => {
        abortRef.current = true;
        setAborting(true);
        exit();
      }}
      onTyped={(next) => {
        typed.current = next;
      }}
    />
  );
}

type BootProps = Readonly<{
  startedAt: number;
  mouse?: MouseSource;
  aborting: boolean;
  onAbort: () => void;
  onTyped: (typed: Typed) => void;
}>;

function BootScreen({ startedAt, mouse, aborting, onAbort, onTyped }: BootProps): ReactNode {
  const { columns, rows } = useTerminalSize();
  const now = useClock(true);
  const armedUntil = useRef(0);
  const [warning, setWarning] = useState(false);
  const [queued, setQueued] = useState<string[]>([]);
  const editor = useInputEditor({ onSubmit: (line) => setQueued((current) => [...current, line]) });
  onTyped({ text: editor.buffer.text, queued });
  useEffect(() => mouse?.onPaste?.((text) => editor.paste(text)), [mouse, editor.paste]);
  useInput((input, key) => {
    if (aborting) return;
    for (const event of splitKeyChunk(input, key)) {
      if (event.key.ctrl && event.input === "c") {
        if (Date.now() < armedUntil.current) return onAbort();
        armedUntil.current = Date.now() + ABORT_WINDOW_MS;
        setWarning(true);
        continue;
      }
      editor.handleKey(event.input, event.key);
    }
  });
  const seconds = Math.max(0, Math.floor((now - startedAt) / 1000));
  const armed = warning && now < armedUntil.current;
  const bottom = bottomRows({
    columns,
    activity: {
      text: aborting
        ? `Encerrando: esperando o modelo terminar de abrir · ${seconds}s`
        : `Iniciando o modelo e o índice · ${seconds}s`,
      isWaitingForPerson: false,
    },
    spinnerGlyph: spinnerFrame(now),
    reasoning: [],
    queued,
    input: editor.buffer,
    placeholder: "Pode ir escrevendo; Enter põe na fila até abrir",
    approval: null,
    footer: {
      left: "sime",
      right: armed ? "Ctrl+C de novo para sair" : "Abrindo…",
      isFlash: armed,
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
