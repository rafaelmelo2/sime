import { describe, expect, test } from "bun:test";
import { splitMouseInput } from "../../src/cli/terminal/mouse.ts";

describe("parser de mouse SGR", () => {
  test("clique, arraste, soltar e roda viram eventos com coordenadas a partir de 0", () => {
    const { events, rest, pending } = splitMouseInput(
      "",
      "\x1b[<0;10;5M\x1b[<32;12;6M\x1b[<0;12;6m\x1b[<64;1;1M\x1b[<65;1;1M",
    );
    expect(rest).toBe("");
    expect(pending).toBe("");
    expect(events.map((event) => event.action)).toEqual([
      "press",
      "drag",
      "release",
      "wheel-up",
      "wheel-down",
    ]);
    expect(events[0]).toMatchObject({ button: "left", x: 9, y: 4, shift: false });
    expect(events[1]).toMatchObject({ x: 11, y: 5 });
  });

  test("texto e teclas passam; sequência cortada espera o próximo pedaço", () => {
    const first = splitMouseInput("", "oi\x1b[<0;3");
    expect(first.rest).toBe("oi");
    expect(first.events).toEqual([]);
    const second = splitMouseInput(first.pending, ";4Mx\x1b[A");
    expect(second.events).toHaveLength(1);
    expect(second.events[0]).toMatchObject({ action: "press", x: 2, y: 3 });
    expect(second.rest).toBe("x\x1b[A");
  });

  test("Esc sozinho não fica preso esperando mouse", () => {
    expect(splitMouseInput("", "\x1b")).toEqual({ events: [], rest: "\x1b", pending: "" });
  });

  test("botão direito e shift são reconhecidos", () => {
    const { events } = splitMouseInput("", "\x1b[<6;2;2M");
    expect(events[0]).toMatchObject({ button: "right", shift: true, action: "press" });
  });
});
