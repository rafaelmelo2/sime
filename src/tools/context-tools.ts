import { z } from "zod";
import type { CallTraceEntry, ContextEngine } from "../context/engine-types.ts";
import type { SearchHit, StoredSymbol } from "../context/types.ts";
import {
  DEFAULT_CONTEXT_LIMIT,
  DEFAULT_OVERVIEW_TOKENS,
  DEFAULT_TRACE_DEPTH,
  MAX_CONTEXT_LIMIT,
  MAX_OVERVIEW_TOKENS,
  MAX_TOOL_OUTPUT_CHARS,
  MAX_TRACE_DEPTH,
} from "./limits.ts";
import { defineTool, type RegisteredTool } from "./registry.ts";

const LIMIT_SCHEMA = z
  .number()
  .int()
  .min(1)
  .max(MAX_CONTEXT_LIMIT)
  .optional()
  .describe(`Quantidade máxima de resultados (padrão ${DEFAULT_CONTEXT_LIMIT})`);

export function clipToolOutput(text: string): string {
  if (text.length <= MAX_TOOL_OUTPUT_CHARS) return text;
  return `${text.slice(0, MAX_TOOL_OUTPUT_CHARS)}\n[saída cortada; refine a consulta]`;
}

function formatHit({ chunk, sources, isStale }: SearchHit): string {
  const title = chunk.title ? ` (${chunk.title})` : "";
  const stale = isStale ? " [desatualizado: o arquivo mudou depois da indexação]" : "";
  const where = `${chunk.path}:${chunk.startLine}-${chunk.endLine}`;
  return `${where}${title} [${sources.join("+")}]${stale}\n${chunk.text}`;
}

function formatSymbol(symbol: StoredSymbol): string {
  return `${symbol.path}:${symbol.startLine}-${symbol.endLine} ${symbol.kind} ${symbol.qualifiedName}`;
}

function formatTraceEntry({ symbol, depth, line }: CallTraceEntry): string {
  const indent = "  ".repeat(depth - 1);
  return `${indent}${symbol.qualifiedName} (${symbol.path}:${symbol.startLine}), chamada na linha ${line}`;
}

function searchContextTool(engine: ContextEngine): RegisteredTool {
  return defineTool({
    name: "search_context",
    description:
      "Busca no índice do projeto (código, Markdown e PDF) por assunto ou palavras. Use para achar onde algo está ou como funciona, antes de abrir arquivos. Devolve caminho:linhas e o trecho.",
    risk: "read",
    inputSchema: z.object({
      query: z
        .string()
        .min(1)
        .describe("O que procurar, em palavras do assunto ou nomes de código"),
      limit: LIMIT_SCHEMA,
    }),
    describeCall: (input) => `Buscar no índice: ${input.query}`,
    run: async (input) => {
      const { hits, warnings } = await engine.search(
        input.query,
        input.limit ?? DEFAULT_CONTEXT_LIMIT,
      );
      const notes = warnings.map((warning) => `Aviso: ${warning}`);
      const body = hits.length === 0 ? ["Nada encontrado."] : hits.map(formatHit);
      return { ok: true, output: clipToolOutput([...notes, ...body].join("\n\n")) };
    },
  });
}

function findSymbolTool(engine: ContextEngine): RegisteredTool {
  return defineTool({
    name: "find_symbol",
    description:
      "Acha onde uma função, classe, método ou tipo é definido, pelo nome (inteiro ou parte). Use quando já souber o nome do que procura.",
    risk: "read",
    inputSchema: z.object({
      name: z.string().min(1).describe("Nome ou parte do nome do símbolo"),
      limit: LIMIT_SCHEMA,
    }),
    describeCall: (input) => `Procurar símbolo: ${input.name}`,
    run: async (input) => {
      const symbols = engine.findSymbols(input.name, input.limit ?? DEFAULT_CONTEXT_LIMIT);
      if (symbols.length === 0) return { ok: true, output: "Nenhum símbolo encontrado." };
      return { ok: true, output: clipToolOutput(symbols.map(formatSymbol).join("\n")) };
    },
  });
}

function traceCallsTool(engine: ContextEngine): RegisteredTool {
  return defineTool({
    name: "trace_calls",
    description:
      'Mostra quem chama uma função ("callers") ou o que ela chama ("callees"). Use para entender o impacto de mudar algo ou seguir o fluxo do código.',
    risk: "read",
    inputSchema: z.object({
      name: z.string().min(1).describe("Nome da função ou método"),
      direction: z
        .enum(["callers", "callees"])
        .describe("callers = quem chama; callees = o que chama"),
      depth: z
        .number()
        .int()
        .min(1)
        .max(MAX_TRACE_DEPTH)
        .optional()
        .describe(`Níveis a seguir, de 1 a ${MAX_TRACE_DEPTH} (padrão ${DEFAULT_TRACE_DEPTH})`),
    }),
    describeCall: (input) => `Rastrear ${input.direction} de ${input.name}`,
    run: async (input) => {
      const entries = engine.traceCalls(
        input.name,
        input.direction,
        input.depth ?? DEFAULT_TRACE_DEPTH,
      );
      if (entries.length === 0) return { ok: true, output: "Nenhuma chamada encontrada." };
      return { ok: true, output: clipToolOutput(entries.map(formatTraceEntry).join("\n")) };
    },
  });
}

function projectOverviewTool(engine: ContextEngine): RegisteredTool {
  return defineTool({
    name: "project_overview",
    description:
      "Mapa do projeto: pastas, linguagens e símbolos centrais. Use no começo de uma tarefa nova ou quando não souber por onde começar.",
    risk: "read",
    inputSchema: z.object({
      budget_tokens: z
        .number()
        .int()
        .min(1)
        .max(MAX_OVERVIEW_TOKENS)
        .optional()
        .describe(`Tamanho máximo do mapa em tokens (padrão ${DEFAULT_OVERVIEW_TOKENS})`),
    }),
    describeCall: () => "Ver o mapa do projeto",
    run: async (input) => {
      const text = engine.overview(input.budget_tokens ?? DEFAULT_OVERVIEW_TOKENS);
      return { ok: true, output: clipToolOutput(text || "Índice ainda vazio.") };
    },
  });
}

export function createContextTools(engine: ContextEngine): RegisteredTool[] {
  return [
    searchContextTool(engine),
    findSymbolTool(engine),
    traceCallsTool(engine),
    projectOverviewTool(engine),
  ];
}
