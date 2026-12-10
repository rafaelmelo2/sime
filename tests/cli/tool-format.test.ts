import { describe, expect, test } from "bun:test";
import { formatErrorMessage } from "../../src/cli/error-format.ts";
import { buildStatusSegments } from "../../src/cli/status-format.ts";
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

describe("buildStatusSegments", () => {
  const base = {
    provider: "local",
    modelId: "m",
    costUsd: 0,
    indexProgress: null,
    expandOutput: false,
  } as const;

  test("custo e indexação só aparecem quando existem", () => {
    expect(buildStatusSegments(base)).toEqual(["local", "m", "Ctrl+O saída: não"]);
    const full = buildStatusSegments({
      ...base,
      provider: "remote",
      costUsd: 0.5,
      indexProgress: { phase: "extraction", processed: 1, total: 2 },
    });
    expect(full).toEqual([
      "opus",
      "m",
      "US$ 0.5000",
      "Indexando 1/2 arquivos",
      "Ctrl+O saída: não",
    ]);
  });
});
