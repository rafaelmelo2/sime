import { closeSync, mkdirSync, openSync } from "node:fs";
import { dirname } from "node:path";
import { type IncomingMessage, parseIncomingLine } from "./json-rpc.ts";

const STDIN_CLOSE_GRACE_MS = 2000;

export type StdioTransportOptions = Readonly<{
  command: string;
  args: readonly string[];
  /** Ambiente completo do filho (process.env mais o do servidor). */
  env: Readonly<Record<string, string | undefined>>;
  cwd?: string;
  /** O stderr do filho vai para este arquivo, nunca para o terminal. */
  stderrFile: string;
  onMessage: (message: IncomingMessage) => void;
  onExit: (description: string) => void;
}>;

export type StdioTransport = Readonly<{
  send: (line: string) => void;
  /** Fecha o stdin, espera 2 s e manda SIGTERM. Resolve quando o processo terminou. */
  close: () => Promise<void>;
}>;

async function readLines(
  stream: ReadableStream<Uint8Array>,
  onLine: (line: string) => void,
): Promise<void> {
  const decoder = new TextDecoder();
  let pending = "";
  for await (const chunk of stream) {
    pending += decoder.decode(chunk, { stream: true });
    let newline = pending.indexOf("\n");
    while (newline >= 0) {
      const line = pending.slice(0, newline).trim();
      pending = pending.slice(newline + 1);
      if (line) onLine(line);
      newline = pending.indexOf("\n");
    }
  }
}

function describeExit(code: number | null, signal: string | number | null): string {
  if (signal) return `o processo foi encerrado pelo sinal ${signal}`;
  return `o processo terminou com código ${code}`;
}

/** Spawn com array de argumentos, sem shell. Lança se o executável não existe. */
export function openStdioTransport(options: StdioTransportOptions): StdioTransport {
  mkdirSync(dirname(options.stderrFile), { recursive: true });
  const stderrFd = openSync(options.stderrFile, "a");
  let processHandle: ReturnType<typeof Bun.spawn>;
  try {
    processHandle = Bun.spawn([options.command, ...options.args], {
      env: options.env,
      cwd: options.cwd,
      stdin: "pipe",
      stdout: "pipe",
      stderr: stderrFd,
    });
  } catch (error) {
    closeSync(stderrFd);
    throw error;
  }
  const stdin = processHandle.stdin as import("bun").FileSink;
  const stdout = processHandle.stdout as ReadableStream<Uint8Array>;
  const reading = readLines(stdout, (line) => {
    const message = parseIncomingLine(line);
    if (message) options.onMessage(message);
  }).catch(() => undefined);
  void processHandle.exited.then(async (code) => {
    await reading;
    closeSync(stderrFd);
    options.onExit(describeExit(code, processHandle.signalCode));
  });
  return {
    send: (line) => {
      stdin.write(line);
      stdin.flush();
    },
    close: () => closeProcess(processHandle, stdin),
  };
}

async function closeProcess(
  handle: ReturnType<typeof Bun.spawn>,
  stdin: import("bun").FileSink,
): Promise<void> {
  try {
    stdin.end();
  } catch {
    // stdin já fechado: o processo provavelmente morreu.
  }
  const terminate = setTimeout(() => handle.kill("SIGTERM"), STDIN_CLOSE_GRACE_MS);
  // Servidor que ignora SIGTERM não pode sobrar vivo.
  const kill = setTimeout(() => handle.kill("SIGKILL"), STDIN_CLOSE_GRACE_MS * 2);
  await handle.exited;
  clearTimeout(terminate);
  clearTimeout(kill);
}
