import { describe, expect, test } from "bun:test";
import {
  choosePortrait,
  parsePortrait,
  portraitFor,
  portraitRows,
} from "../../../src/cli/layout/portrait.ts";

describe("retrato em meia-célula", () => {
  test("cada linha do terminal junta dois pixels: frente em cima, fundo embaixo", () => {
    const rows = portraitRows(parsePortrait("ff000000ff00\n0000ffffffff\n123456abcdef\n"));
    expect(rows).toHaveLength(2);
    expect(rows[0]?.[0]).toEqual({
      text: "▀",
      style: { color: "#ff0000", backgroundColor: "#0000ff" },
    });
    expect(rows[0]?.[1]?.style).toEqual({ color: "#00ff00", backgroundColor: "#ffffff" });
    expect(rows[1]?.[0]?.style).toEqual({ color: "#123456" });
  });

  test("linha inválida diz onde e o que esperava", () => {
    expect(() => parsePortrait("ff00")).toThrow("linha 1");
  });

  test("os arquivos embutidos têm o tamanho esperado", () => {
    expect(portraitFor("large")).toHaveLength(22);
    expect(portraitFor("large")[0]).toHaveLength(30);
    expect(portraitFor("small")).toHaveLength(16);
    expect(portraitFor("small")[0]).toHaveLength(22);
  });

  test("tamanho pela janela; pequena demais fica só texto", () => {
    expect(choosePortrait(40, 120)).toBe("large");
    expect(choosePortrait(30, 110)).toBe("small");
    expect(choosePortrait(24, 80)).toBeNull();
    expect(choosePortrait(50, 60)).toBeNull();
  });
});
