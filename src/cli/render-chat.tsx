import { render } from "ink";
import { shortSessionId } from "../sessions/session-catalog.ts";
import { type ChatBoot, ChatRoot } from "./chat-root.tsx";
import { runPlainChat } from "./plain-chat.ts";
import { FrameWriter, type TerminalOutput } from "./terminal/frame-writer.ts";
import { createMouseInput } from "./terminal/mouse-input.ts";
import { enterFullScreen } from "./terminal/screen-mode.ts";

/**
 * Ink na tela cheia: `debug` faz o Ink escrever o quadro inteiro a cada desenho, sem mover o
 * cursor, e o `FrameWriter` transforma isso em escrita só das linhas que mudaram, em posição
 * absoluta. Evita o modo incremental do Ink 6.8 (sobe uma linha a menos e rola a tela) e o
 * modo padrão (reescreve o quadro inteiro, retrato incluído, a cada tique do spinner).
 */
export function fullScreenInkOptions(output: TerminalOutput, stdin: NodeJS.ReadStream) {
  const writer = new FrameWriter(output);
  const options = {
    debug: true,
    exitOnCtrlC: false,
    patchConsole: false,
    stdout: writer as unknown as NodeJS.WriteStream,
    stdin,
  } as const;
  return { options, close: () => writer.close(), dispose: () => writer.dispose() };
}

/** Frase que fica na tela normal depois de sair; sem mensagem nenhuma, não há o que retomar. */
export function exitSummary(sessionId: string, hadMessages: boolean): string {
  if (!hadMessages) return "";
  return `Conversa salva. Para continuar: sime --resume ${shortSessionId(sessionId)}\n`;
}

/** O que a tela cheia usa do processo; nos testes, um falso. */
export type FullScreenDeps = Readonly<{
  stdin: NodeJS.ReadStream;
  stdout: TerminalOutput;
  proc: Readonly<{
    on: (event: string, listener: (error?: unknown) => void) => unknown;
    off: (event: string, listener: (error?: unknown) => void) => unknown;
    /** Encerramento depois de erro solto (no sime, SIGTERM: passa pela limpeza do startChat). */
    terminate: () => void;
    writeError: (text: string) => void;
  }>;
}>;

/**
 * Tela cheia: tela alternativa, mouse e colar entre colchetes. Devolve a frase para a tela
 * normal. Em todo caminho de saída (fim normal, erro, sinal) o FrameWriter fecha antes de a
 * tela normal voltar, então nenhum quadro cai nela.
 */
export async function runFullScreen(
  start: () => Promise<ChatBoot>,
  deps: FullScreenDeps,
): Promise<string> {
  const { stdin, stdout, proc } = deps;
  let hadMessages = false;
  let sessionId = "";
  const watched = async (): Promise<ChatBoot> => {
    const boot = await start();
    sessionId = boot.harness.getStatus().sessionId;
    boot.harness.bus.onAny((event) => {
      if (event.type === "user.message") hadMessages = true;
      if (event.type === "session.created" || event.type === "session.resumed") {
        sessionId = event.sessionId;
      }
    });
    return boot;
  };
  const input = createMouseInput(stdin);
  const ink = fullScreenInkOptions(stdout, input.stdin);
  const restore = enterFullScreen(stdout, proc, () => {
    ink.close();
    if (stdin.isTTY) stdin.setRawMode(false);
  });
  const onCrash = (error: unknown) => {
    restore();
    const detail = error instanceof Error ? (error.stack ?? error.message) : String(error);
    proc.writeError(`Erro inesperado no sime: ${detail}\n`);
    proc.terminate();
  };
  proc.on("uncaughtException", onCrash);
  proc.on("unhandledRejection", onCrash);
  try {
    const instance = render(<ChatRoot start={watched} mouse={input} />, ink.options);
    await instance.waitUntilExit();
  } finally {
    proc.off("uncaughtException", onCrash);
    proc.off("unhandledRejection", onCrash);
    input.dispose();
    restore();
    ink.dispose();
  }
  return exitSummary(sessionId, hadMessages);
}

/**
 * Tela cheia quando stdin e stdout são terminal; senão, modo simples por linhas. A tela abre
 * antes de o modelo e o índice subirem (`start`). O Ctrl+C é tratado pela tela (duas vezes
 * para sair), por isso o Ink não sai sozinho.
 */
export async function renderChat(start: () => Promise<ChatBoot>): Promise<void> {
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    return runPlainChat((await start()).harness);
  }
  const summary = await runFullScreen(start, {
    stdin: process.stdin,
    stdout: process.stdout,
    proc: {
      on: (event, listener) => process.on(event, listener),
      off: (event, listener) => process.off(event, listener),
      terminate: () => process.kill(process.pid, "SIGTERM"),
      writeError: (text) => process.stderr.write(text),
    },
  });
  process.stdout.write(summary);
}
