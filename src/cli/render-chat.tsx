import { render } from "ink";
import type { Harness } from "../harness/types.ts";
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
  return { options, dispose: () => writer.dispose() };
}

/** Frase que fica na tela normal depois de sair; sem mensagem nenhuma, não há o que retomar. */
export function exitSummary(sessionId: string, hadMessages: boolean): string {
  if (!hadMessages) return "";
  return `Sessão ${sessionId} salva. Para continuar: abra o sime e use /resume.\n`;
}

/**
 * Tela cheia (tela alternativa + mouse + colar entre colchetes) quando stdin e stdout são
 * terminal; senão, modo simples por linhas. A tela abre antes de o modelo e o índice subirem
 * (`start`). O terminal volta ao normal sempre: no fim, em erro e nos sinais.
 * O Ctrl+C é tratado pela tela (duas vezes para sair), por isso o Ink não sai sozinho.
 */
export async function renderChat(start: () => Promise<ChatBoot>): Promise<void> {
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    return runPlainChat((await start()).harness);
  }
  const opened: { harness: Harness | null } = { harness: null };
  let hadMessages = false;
  const watched = async (): Promise<ChatBoot> => {
    const boot = await start();
    opened.harness = boot.harness;
    boot.harness.bus.onAny((event) => {
      if (event.type === "user.message") hadMessages = true;
    });
    return boot;
  };
  const input = createMouseInput(process.stdin);
  const restore = enterFullScreen(process.stdout, process, () => {
    if (process.stdin.isTTY) process.stdin.setRawMode(false);
  });
  // Erro solto não pode deixar o terminal preso na tela cheia: devolve a tela, mostra o erro
  // e pede o encerramento pelo SIGTERM, que passa pela limpeza do startChat (servidor, índice).
  const onCrash = (error: unknown) => {
    restore();
    const detail = error instanceof Error ? (error.stack ?? error.message) : String(error);
    process.stderr.write(`Erro inesperado no sime: ${detail}\n`);
    process.kill(process.pid, "SIGTERM");
  };
  process.on("uncaughtException", onCrash);
  process.on("unhandledRejection", onCrash);
  const ink = fullScreenInkOptions(process.stdout, input.stdin);
  try {
    const instance = render(
      <ChatRoot
        start={watched}
        mouse={input}
        onAbort={() => process.kill(process.pid, "SIGINT")}
      />,
      ink.options,
    );
    await instance.waitUntilExit();
  } finally {
    process.off("uncaughtException", onCrash);
    process.off("unhandledRejection", onCrash);
    input.dispose();
    ink.dispose();
    restore();
  }
  if (opened.harness) {
    process.stdout.write(exitSummary(opened.harness.getStatus().sessionId, hadMessages));
  }
}
