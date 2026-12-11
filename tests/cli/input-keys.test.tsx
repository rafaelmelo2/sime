import { describe, expect, test } from "bun:test";
import { render } from "ink-testing-library";
import { App } from "../../src/cli/App.tsx";
import { deleteWordBackward, moveLine } from "../../src/cli/input-buffer.ts";
import { createFakeHarness } from "./fake-harness.ts";

const settle = () => Bun.sleep(50);

async function typeAll(app: ReturnType<typeof render>, keys: readonly string[]) {
  for (const key of keys) {
    app.stdin.write(key);
    await settle();
  }
}

describe("teclas da entrada", () => {
  test("Shift+Enter (kitty), Alt+Enter e \\ + Enter fazem nova linha; Enter sozinho envia", async () => {
    const harness = createFakeHarness();
    const app = render(<App harness={harness} />);
    await settle();
    await typeAll(app, ["um", "\x1b[13;2u", "dois", "\x1b\r", "tres\\", "\r", "quatro"]);
    expect(harness.calls).toEqual([]);
    expect(app.lastFrame()).toContain("› um");
    await typeAll(app, ["\r"]);
    expect(harness.calls).toEqual(["send:um\ndois\ntres\nquatro"]);
    app.unmount();
  });

  test("Ctrl+Backspace (\\x08 no WT), Alt+Backspace e Ctrl+W apagam a palavra antes do cursor", async () => {
    const harness = createFakeHarness();
    const app = render(<App harness={harness} />);
    await settle();
    await typeAll(app, ["um dois tres quatro cinco", "\x08", "\x1b\x7f", "\x17", "\r"]);
    expect(harness.calls).toEqual(["send:um dois"]);
    app.unmount();
  });

  test("Ctrl+Enter com o agente trabalhando: interrompe e a mensagem sai primeiro", async () => {
    const harness = createFakeHarness();
    const sent: string[] = [];
    let finish = () => {};
    const busy = {
      ...harness,
      sendUserMessage: async (text: string) => {
        sent.push(text);
        harness.bus.emit({ type: "user.message", text });
        await new Promise<void>((resolve) => {
          finish = resolve;
        });
        harness.bus.emit({ type: "turn.activity", phase: "idle", message: "" });
      },
      cancelTurn: () => {
        harness.calls.push("cancel");
        finish();
      },
    };
    const app = render(<App harness={busy} />);
    await settle();
    await typeAll(app, ["primeira", "\r", "na fila", "\r"]);
    expect(app.lastFrame()).toContain("Ctrl+Enter envia agora");
    await typeAll(app, ["urgente", "\x1b[13;5u"]);
    expect(harness.calls).toContain("cancel");
    expect(sent).toEqual(["primeira", "urgente"]);
    finish();
    await settle();
    expect(sent).toEqual(["primeira", "urgente", "na fila"]);
    finish();
    app.unmount();
  });

  test("↑ e ↓ andam entre linhas do texto antes de ir ao histórico", () => {
    const buffer = { text: "abc\nde\nfghi", cursor: 10 };
    expect(moveLine(buffer, -1)).toEqual({ text: buffer.text, cursor: 6 });
    expect(moveLine({ text: buffer.text, cursor: 2 }, -1)).toBeNull();
    expect(moveLine({ text: buffer.text, cursor: 2 }, 1)).toEqual({ text: buffer.text, cursor: 6 });
    expect(deleteWordBackward({ text: "ola  mundo  ", cursor: 12 })).toEqual({
      text: "ola  ",
      cursor: 5,
    });
  });
});
