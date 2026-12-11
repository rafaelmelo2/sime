import { describe, expect, test } from "bun:test";
import { copyToClipboard, isWsl, osc52 } from "../../src/cli/terminal/clipboard.ts";

describe("área de transferência", () => {
  test("OSC 52 leva o texto em base64 de UTF-8 (acentos intactos)", () => {
    const sequence = osc52("ação");
    expect(sequence.startsWith("\x1b]52;c;")).toBe(true);
    expect(sequence.endsWith("\x07")).toBe(true);
    const payload = sequence.slice("\x1b]52;c;".length, -1);
    expect(Buffer.from(payload, "base64").toString("utf8")).toBe("ação");
  });

  test("dentro do tmux a sequência vai embrulhada", () => {
    const sequence = osc52("x", { TMUX: "/tmp/tmux" });
    expect(sequence.startsWith("\x1bPtmux;\x1b\x1b]52;c;")).toBe(true);
    expect(sequence.endsWith("\x1b\\")).toBe(true);
  });

  test("WSL também copia pelo PowerShell; fora dele, só OSC 52", () => {
    const written: string[] = [];
    const viaWindows: string[] = [];
    const deps = {
      writeTerminal: (text: string) => written.push(text),
      powershell: async (text: string) => {
        viaWindows.push(text);
        return true;
      },
    };
    copyToClipboard("olá", { ...deps, env: { WSL_DISTRO_NAME: "Ubuntu" } });
    copyToClipboard("oi", { ...deps, env: {}, readVersion: () => "Linux version 6.8 generic" });
    expect(written).toHaveLength(2);
    expect(viaWindows).toEqual(["olá"]);
  });

  test("detecta WSL pelo /proc/version e tolera falha de leitura", () => {
    expect(isWsl({}, () => "Linux 6.18-microsoft-standard-WSL2")).toBe(true);
    expect(
      isWsl({}, () => {
        throw new Error("sem /proc");
      }),
    ).toBe(false);
  });
});
