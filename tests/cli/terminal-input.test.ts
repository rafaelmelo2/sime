import { describe, expect, test } from "bun:test";
import { NO_KEY, splitKeyChunk } from "../../src/cli/key-chunks.ts";
import { INITIAL_INPUT_STATE, splitTerminalInput } from "../../src/cli/terminal/terminal-input.ts";

describe("entrada crua do terminal", () => {
  test("colar entre os marcadores vira um texto só, com as quebras; Enter fora dele é tecla", () => {
    const split = splitTerminalInput(INITIAL_INPUT_STATE, "a\x1b[200~um\rdois\x1b[201~\r");
    expect(split.pastes).toEqual(["um\rdois"]);
    expect(split.keys).toBe("a\r");
    expect(split.state).toEqual(INITIAL_INPUT_STATE);
  });

  test("colagem grande em vários pedaços, com o marcador cortado no meio", () => {
    let state = INITIAL_INPUT_STATE;
    const pastes: string[] = [];
    let keys = "";
    for (const chunk of ["\x1b[20", "0~primeiro ", "pedaço\x1b[2", "01~x"]) {
      const split = splitTerminalInput(state, chunk);
      state = split.state;
      pastes.push(...split.pastes);
      keys += split.keys;
    }
    expect(pastes).toEqual(["primeiro pedaço"]);
    expect(keys).toBe("x");
  });

  test("mouse sai, Esc sozinho passa, Delete vira Ctrl+D", () => {
    const split = splitTerminalInput(INITIAL_INPUT_STATE, "\x1b[<0;3;4M\x1b\x1b[3~");
    expect(split.mouse).toHaveLength(1);
    expect(split.keys).toBe("\x1b\x04");
  });
});

describe("rajada de teclas num pedaço só", () => {
  test("cada controle vira a sua tecla; texto comum continua junto; controle sem atalho some", () => {
    const events = splitKeyChunk("ab\x7f\x7f\x0f\x00cd\r\n", NO_KEY);
    expect(
      events.map((event) => [event.input, event.key.delete, event.key.ctrl, event.key.return]),
    ).toEqual([
      ["ab", false, false, false],
      ["", true, false, false],
      ["", true, false, false],
      ["o", false, true, false],
      ["cd", false, false, false],
      ["\r", false, false, true],
    ]);
  });

  test("tecla isolada e texto sem controle passam como vieram", () => {
    expect(splitKeyChunk("x", NO_KEY)).toEqual([{ input: "x", key: NO_KEY }]);
    expect(splitKeyChunk("olá", NO_KEY)).toEqual([{ input: "olá", key: NO_KEY }]);
  });
});
