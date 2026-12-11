import { describe, expect, test } from "bun:test";
import { EventEmitter } from "node:events";
import type { ChatBoot } from "../../src/cli/chat-root.tsx";
import { runFullScreen } from "../../src/cli/render-chat.tsx";
import { createFakeHarness } from "./fake-harness.ts";
import { createVtScreen } from "./support/vt-screen.ts";

const LEAVE = "\x1b[?1049l";
const settle = (ms = 60) => Bun.sleep(ms);

class FakeTty extends EventEmitter {
  readonly isTTY = true;
  readonly rows = 24;
  readonly columns = 80;
  raw = "";
  write(data: string): boolean {
    this.raw += data;
    return true;
  }
}

class FakeStdin extends EventEmitter {
  readonly isTTY = true;
  setEncoding() {}
  setRawMode() {}
  ref() {}
  unref() {}
  pause() {}
  type(text: string) {
    this.emit("data", text);
  }
}

class FakeProcess extends EventEmitter {
  terminated = 0;
  errors: string[] = [];
  terminate = () => {
    this.terminated += 1;
  };
  writeError = (text: string) => {
    this.errors.push(text);
  };
}

function setup(start: () => Promise<ChatBoot>) {
  const stdout = new FakeTty();
  const stdin = new FakeStdin();
  const proc = new FakeProcess();
  const done = runFullScreen(start, {
    stdout,
    stdin: stdin as unknown as NodeJS.ReadStream,
    proc,
  });
  return { stdout, stdin, proc, done };
}

/** Depois de voltar à tela normal, nada de quadro: nem posição absoluta nem saída sincronizada. */
function expectNothingDrawnAfterLeaving(raw: string): void {
  const leave = raw.indexOf(LEAVE);
  expect(leave).toBeGreaterThan(0);
  const after = raw.slice(leave + LEAVE.length);
  // biome-ignore lint/suspicious/noControlCharactersInRegex: posição absoluta começa com ESC
  expect(after).not.toMatch(/\x1b\[\d+;\d*H/);
  expect(after).not.toContain("\x1b[?2026h");
  expect(after).not.toContain("\x1b[?1049h");
  expect(raw.split(LEAVE)).toHaveLength(2);
  // A tela normal (aqui, um terminal limpo com o shell) continua com o que tinha.
  const shell = createVtScreen(24, 80);
  shell.feed("linha do shell\r\n");
  shell.feed(after);
  expect(shell.lines()[0]).toBe("linha do shell");
}

const ready =
  (harness = createFakeHarness()) =>
  async (): Promise<ChatBoot> => ({
    harness,
    initialEvents: [],
  });

describe("caminhos de saída da tela cheia", () => {
  test("/exit", async () => {
    const run = setup(ready());
    await settle();
    run.stdin.type("/exit");
    await settle();
    run.stdin.type("\r");
    expect(await run.done).toBe("");
    expectNothingDrawnAfterLeaving(run.stdout.raw);
  });

  test("Ctrl+C duas vezes depois de aberta", async () => {
    const harness = createFakeHarness();
    const run = setup(ready(harness));
    await settle();
    run.stdin.type("oi\r");
    await settle();
    run.stdin.type("\x03");
    await settle();
    run.stdin.type("\x03");
    // Houve conversa: a frase final diz como voltar, sem o id inteiro.
    expect(await run.done).toBe(
      "Conversa salva. Para continuar: abra o sime nesta pasta e use /resume 1.\n",
    );
    expect(harness.calls).toContain("shutdown");
    expectNothingDrawnAfterLeaving(run.stdout.raw);
  });

  test("Ctrl+C duas vezes durante a abertura", async () => {
    let open: (boot: ChatBoot) => void = () => {};
    const run = setup(
      () =>
        new Promise<ChatBoot>((resolve) => {
          open = resolve;
        }),
    );
    await settle();
    run.stdin.type("\x03");
    await settle();
    run.stdin.type("\x03");
    await settle();
    open({ harness: createFakeHarness(), initialEvents: [] });
    await run.done;
    expect(run.proc.terminated).toBe(0);
    expectNothingDrawnAfterLeaving(run.stdout.raw);
  });

  test("erro na abertura", async () => {
    const run = setup(async () => {
      await settle(20);
      throw new Error("runtime ausente");
    });
    await expect(run.done).rejects.toThrow("runtime ausente");
    expectNothingDrawnAfterLeaving(run.stdout.raw);
  });

  test("sinal: a tela normal volta e o quadro que o Ink ainda desenha não cai nela", async () => {
    const harness = createFakeHarness();
    const run = setup(ready(harness));
    await settle();
    run.proc.emit("SIGTERM");
    // O Ink continua vivo até o startChat encerrar o processo: um evento força outro quadro.
    harness.bus.emit({ type: "assistant.message", providerId: "p", text: "depois do sinal" });
    await settle();
    expectNothingDrawnAfterLeaving(run.stdout.raw);
    run.stdin.type("\x03");
    await settle();
    run.stdin.type("\x03");
    await run.done;
    expectNothingDrawnAfterLeaving(run.stdout.raw);
  });

  test("erro solto: devolve a tela, mostra o erro e pede o encerramento", async () => {
    const run = setup(ready());
    await settle();
    run.proc.emit("uncaughtException", new Error("falha proposital"));
    await settle();
    expect(run.proc.terminated).toBe(1);
    expect(run.proc.errors.join("")).toContain("falha proposital");
    expectNothingDrawnAfterLeaving(run.stdout.raw);
    run.stdin.type("\x03");
    await settle();
    run.stdin.type("\x03");
    await run.done;
  });
});
