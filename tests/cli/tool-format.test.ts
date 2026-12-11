import { describe, expect, test } from "bun:test";
import { formatErrorMessage } from "../../src/cli/error-format.ts";
import { footerLeft, footerRight } from "../../src/cli/footer-format.ts";
import { formatToolCall } from "../../src/cli/tool-format.ts";

describe("formatToolCall", () => {
  test("ferramentas conhecidas ganham nome amigável", () => {
    expect(formatToolCall("read_file", { path: "sites/jivis/index.html" })).toBe(
      "Ler sites/jivis/index.html",
    );
    expect(formatToolCall("run_command", { command: "mkdir -p\n a/b" })).toBe(
      "Executar mkdir -p a/b",
    );
    expect(formatToolCall("search_text", { pattern: "hamburg|burguer" })).toBe(
      'Buscar "hamburg|burguer"',
    );
    expect(formatToolCall("write_file", { path: "novo.html", content: "x" })).toBe(
      "Escrever novo.html",
    );
    expect(formatToolCall("edit_file", { path: "calc.ts" })).toBe("Editar calc.ts");
    expect(formatToolCall("delegate_task", { agent: "developer", task: "t" })).toBe(
      "Delegar → developer",
    );
  });

  test("ferramenta desconhecida mostra nome e JSON cortado", () => {
    const text = formatToolCall("custom", { texto: "x".repeat(200) });
    expect(text.startsWith('custom {"texto":"xxx')).toBe(true);
    expect(text.length).toBeLessThan(80);
    expect(formatToolCall("custom", {})).toBe("custom");
  });

  test("input fora do formato esperado cai no JSON", () => {
    expect(formatToolCall("read_file", "solto")).toBe("read_file solto");
  });
});

describe("formatErrorMessage", () => {
  const raw =
    'llama-server 400: {"error":{"code":400,"message":"request (9000 tokens) exceeds the \\"available\\" context","type":"exceed_context_size_error"}}';

  test("extrai a mensagem do JSON e dá dica de contexto", () => {
    const formatted = formatErrorMessage(raw);
    expect(formatted.message).toBe('request (9000 tokens) exceeds the "available" context');
    expect(formatted.hint).toContain("contextTokens");
  });

  test("erro comum passa como está, sem dica", () => {
    expect(formatErrorMessage("conexão recusada")).toEqual({
      message: "conexão recusada",
      hint: null,
    });
  });

  test("texto longo sem JSON é cortado", () => {
    expect(formatErrorMessage("x".repeat(1000)).message.length).toBe(300);
  });
});

describe("rodapé", () => {
  const base = {
    model: "local · m",
    costUsd: 0,
    indexProgress: null,
    expandOutput: false,
    hasApproval: false,
    isBusy: false,
    rowsBelow: 0,
    flash: null,
  } as const;

  test("custo e indexação só aparecem quando existem", () => {
    expect(footerLeft(base)).toBe("local · m");
    const full = footerLeft({
      ...base,
      costUsd: 0.5,
      indexProgress: { phase: "extraction", processed: 1, total: 2 },
    });
    expect(full).toBe("local · m · US$ 0.5000 · Indexando 1/2 arquivos");
  });

  test("a dica da direita segue o momento, e o aviso passageiro vence", () => {
    expect(footerRight(base)).toBe("/help comandos · Ctrl+O mostra saídas");
    expect(footerRight({ ...base, isBusy: true })).toBe("Esc interrompe");
    expect(footerRight({ ...base, isBusy: true, rowsBelow: 12 })).toContain("12 linhas abaixo");
    expect(footerRight({ ...base, hasApproval: true })).toBe("Esc interrompe o turno");
    expect(footerRight({ ...base, hasApproval: true, flash: "Copiado!" })).toBe("Copiado!");
  });
});
