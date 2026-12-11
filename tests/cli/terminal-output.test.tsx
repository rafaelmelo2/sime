import { describe, expect, test } from "bun:test";
import { EventEmitter } from "node:events";
import { render } from "ink";
import { App } from "../../src/cli/App.tsx";
import { fullScreenInkOptions } from "../../src/cli/render-chat.tsx";
import { createFakeHarness } from "./fake-harness.ts";
import { createVtScreen } from "./support/vt-screen.ts";

const ROWS = 30;
const COLUMNS = 110;

class FakeTty extends EventEmitter {
  readonly isTTY = true;
  readonly rows = ROWS;
  readonly columns = COLUMNS;
  readonly raw: string[] = [];
  constructor(private readonly onWrite: (data: string) => void) {
    super();
  }
  write(data: string): boolean {
    this.raw.push(data);
    this.onWrite(data);
    return true;
  }
}

class FakeStdin extends EventEmitter {
  readonly isTTY = true;
  setEncoding() {}
  setRawMode() {}
  ref() {}
  unref() {}
  read() {
    return null;
  }
}

describe("saída crua do terminal na tela cheia", () => {
  test("streaming longo redesenha no lugar: sem rolar, sem limpar a tela, quadro alinhado", async () => {
    const screen = createVtScreen(ROWS, COLUMNS);
    const stdout = new FakeTty((data) => screen.feed(data));
    const harness = createFakeHarness();
    const ink = fullScreenInkOptions(stdout, new FakeStdin() as unknown as NodeJS.ReadStream);
    const instance = render(<App harness={harness} />, ink.options);
    await Bun.sleep(60);
    harness.bus.emit({ type: "user.message", text: "explica" });
    for (let index = 0; index < 120; index += 1) {
      harness.bus.emit({ type: "assistant.delta", text: `palavra${index} ` });
      if (index % 10 === 0) harness.bus.emit({ type: "assistant.delta", text: "\n\n" });
      await Bun.sleep(4);
    }
    await Bun.sleep(120);
    const lines = screen.lines();
    instance.unmount();
    const raw = stdout.raw.join("");
    expect(raw).not.toContain("\x1b[2J");
    expect(raw).not.toContain("\x1b[3J");
    expect(screen.scrolls).toBe(0);
    expect(screen.clears).toBe(0);
    // O quadro ocupa a janela inteira: rodapé na última linha, entrada entre as duas réguas.
    expect(lines[ROWS - 1]).toContain("local · modelo-x");
    expect(lines[ROWS - 2]).toMatch(/^─+$/);
    expect(lines[ROWS - 4]).toMatch(/^─+$/);
    expect(lines.join("\n")).toContain("palavra119");
    ink.dispose();
  }, 30_000);

  test("o spinner não redesenha o retrato: poucos bytes por segundo com o turno parado", async () => {
    const screen = createVtScreen(ROWS, COLUMNS);
    const stdout = new FakeTty((data) => screen.feed(data));
    const harness = createFakeHarness();
    const ink = fullScreenInkOptions(stdout, new FakeStdin() as unknown as NodeJS.ReadStream);
    const instance = render(<App harness={harness} />, ink.options);
    await Bun.sleep(80);
    harness.bus.emit({ type: "user.message", text: "oi" });
    await Bun.sleep(300);
    const before = stdout.raw.join("").length;
    await Bun.sleep(1000);
    const perSecond = stdout.raw.join("").length - before;
    const lines = screen.lines();
    instance.unmount();
    ink.dispose();
    // Com o retrato (30 linhas, ~18 KB por quadro inteiro) isso passava de 100 KB/s.
    expect(perSecond).toBeLessThan(2000);
    expect(lines.join("\n")).toContain("Pensando");
    expect(lines[0]).toContain("sime");
  });
});
