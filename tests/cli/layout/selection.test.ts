import { describe, expect, test } from "bun:test";
import { markdownRows } from "../../../src/cli/layout/markdown-rows.ts";
import { decorativeRow, type Row, wrapRuns } from "../../../src/cli/layout/rows.ts";
import { selectedText } from "../../../src/cli/layout/selection.ts";

const all = (rows: readonly Row[]) => ({
  anchor: { row: 0, col: 0 },
  focus: { row: rows.length - 1, col: 500 },
});

describe("seleção vira texto lógico", () => {
  test("parágrafo quebrado pela largura volta inteiro, sem recuo", () => {
    const text = "Uma frase comprida com acentuação que não cabe numa linha só da tela.";
    const rows = markdownRows(text, 20, 2);
    expect(rows.length).toBeGreaterThan(2);
    expect(selectedText(rows, all(rows))).toBe(text);
  });

  test("decoração (borda de código, rótulo da linguagem) não entra; quebras reais ficam", () => {
    const source = "Veja:\n\n```ts\nconst a = 1;\nconst b = 2;\n```";
    const rows = markdownRows(source, 60, 2);
    expect(selectedText(rows, all(rows))).toBe("Veja:\n\nconst a = 1;\nconst b = 2;");
  });

  test("lista mantém os marcadores e o recuo pendurado não aparece", () => {
    const rows = markdownRows("- primeiro item bem comprido aqui\n- segundo", 16, 2);
    expect(selectedText(rows, all(rows))).toBe("• primeiro item bem comprido aqui\n• segundo");
  });

  test("seleção parcial pega da coluna inicial à final, inclusive, de trás para frente também", () => {
    const rows: Row[] = [
      { prefix: [{ text: "  " }], content: [{ text: "olá mundo" }], continues: false },
    ];
    const forward = { anchor: { row: 0, col: 2 }, focus: { row: 0, col: 4 } };
    expect(selectedText(rows, forward)).toBe("olá");
    expect(selectedText(rows, { anchor: forward.focus, focus: forward.anchor })).toBe("olá");
  });

  test("linhas só de enfeite são puladas", () => {
    const rows: Row[] = [
      { prefix: [], content: [{ text: "a" }], continues: false },
      decorativeRow([{ text: "╰────╯" }]),
      { prefix: [], content: [{ text: "b" }], continues: false },
    ];
    expect(selectedText(rows, all(rows))).toBe("a\nb");
  });

  test("palavra maior que a largura é cortada e a cópia junta de novo", () => {
    const lines = wrapRuns([{ text: "abcdefghij" }], 4);
    expect(lines.map((line) => line.runs.map((run) => run.text).join(""))).toEqual([
      "abcd",
      "efgh",
      "ij",
    ]);
    expect(lines.map((line) => line.continues)).toEqual([true, true, false]);
  });
});
