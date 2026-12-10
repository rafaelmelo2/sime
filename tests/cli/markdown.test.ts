import { describe, expect, test } from "bun:test";
import { parseInline, parseMarkdown } from "../../src/cli/markdown-parse.ts";

describe("parseMarkdown", () => {
  test("reconhece título, lista, parágrafo e bloco de código", () => {
    const blocks = parseMarkdown("# Oi\n\ntexto\nlinha\n\n- a\n- b\n\n```ts\nconst x = 1;\n```");
    expect(blocks).toEqual([
      { kind: "heading", level: 1, text: "Oi" },
      { kind: "paragraph", text: "texto\nlinha" },
      { kind: "list", ordered: false, items: ["a", "b"] },
      { kind: "code", language: "ts", lines: ["const x = 1;"] },
    ]);
  });

  test("bloco de código sem fechamento vai até o fim", () => {
    expect(parseMarkdown("```\na\nb")).toEqual([{ kind: "code", language: "", lines: ["a", "b"] }]);
  });

  test("HTML permanece texto", () => {
    expect(parseMarkdown("<b>x</b>")).toEqual([{ kind: "paragraph", text: "<b>x</b>" }]);
  });
});

test("lista numerada é marcada como ordenada", () => {
  expect(parseMarkdown("1. um\n2. dois")).toEqual([
    { kind: "list", ordered: true, items: ["um", "dois"] },
  ]);
});

describe("parseInline", () => {
  test("separa negrito e código inline", () => {
    expect(parseInline("um **forte** e `cod`")).toEqual([
      { kind: "text", text: "um " },
      { kind: "bold", text: "forte" },
      { kind: "text", text: " e " },
      { kind: "code", text: "cod" },
    ]);
  });

  test("itálico com * e _, sem quebrar snake_case", () => {
    expect(parseInline("*a* e _b_ e snake_case_nome")).toEqual([
      { kind: "italic", text: "a" },
      { kind: "text", text: " e " },
      { kind: "italic", text: "b" },
      { kind: "text", text: " e snake_case_nome" },
    ]);
  });
});
