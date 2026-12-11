import { useStdout } from "ink";
import { useEffect, useState } from "react";

const DEFAULT_COLUMNS = 80;
const DEFAULT_ROWS = 24;

export type TerminalSize = Readonly<{ columns: number; rows: number }>;

function readSize(stdout: NodeJS.WriteStream): TerminalSize {
  return { columns: stdout.columns || DEFAULT_COLUMNS, rows: stdout.rows || DEFAULT_ROWS };
}

/** Tamanho da janela, atualizado quando ela muda. */
export function useTerminalSize(): TerminalSize {
  const { stdout } = useStdout();
  const [size, setSize] = useState(() => readSize(stdout));
  useEffect(() => {
    const onResize = () => setSize(readSize(stdout));
    stdout.on("resize", onResize);
    return () => {
      stdout.off("resize", onResize);
    };
  }, [stdout]);
  return size;
}
