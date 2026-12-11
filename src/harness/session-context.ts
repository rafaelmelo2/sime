import { DEFAULT_LOCAL_CONTEXT_TOKENS } from "../config/schema.ts";
import type { AssembledContext, ContextEngine, ContextReference } from "../context/engine-types.ts";
import { estimateTokens } from "../context/types.ts";
import type { EventBus } from "../events/bus.ts";
import type { MemoryRecord, MemoryStore } from "../memory/types.ts";
import { LOCAL_MAX_OUTPUT_TOKENS } from "../providers/limits.ts";
import type { ChatMessage, PromptPrefix } from "../providers/types.ts";
import type { ToolRegistry } from "../tools/types.ts";
import { fitHistoryToBudget, trimOldContexts } from "./history-budget.ts";
import { embedRetrievedContexts, withContextOnLastUser } from "./retrieved-context.ts";
import { WINDOW_SAFETY_FRACTION } from "./turn-budget.ts";

export const OVERVIEW_FRACTION = 0.06;
export const RETRIEVED_FRACTION = 0.18;
/** Teto de histórico enviado ao Opus: a janela dele é grande, mas custa por token. */
export const REMOTE_HISTORY_TOKENS = 150_000;
const PROMPT_MEMORY_LIMIT = 20;

export type ProviderKind = "local" | "remote";

export type ContextSessionOptions = Readonly<{
  engine?: ContextEngine;
  memory?: MemoryStore;
  workspace: string;
  basePrompt: string;
  registry: ToolRegistry;
  bus: EventBus;
  contextTokens?: number;
  /**
   * Falso no orquestrador (ADR 0011, decisão 2): sem visão do projeto no prompt e sem contexto
   * recuperado na mensagem; quem busca é o `contextualizer`. Padrão: verdadeiro.
   */
  automaticContext?: boolean;
}>;

export type ContextSession = Readonly<{
  /**
   * Recupera o contexto da última mensagem do usuário e o guarda nela. Ele fica no histórico:
   * nos turnos seguintes a mensagem volta igual e o prompt não muda no meio (ADR 0009).
   */
  attachContext: (history: readonly ChatMessage[]) => Promise<ChatMessage[]>;
  /**
   * Acima do orçamento, tira de uma vez os contextos antigos até a metade dele. O harness guarda o
   * resultado no histórico, para o corte não se repetir (e mudar o prompt) a cada turno.
   */
  trimContexts: (history: readonly ChatMessage[], kind: ProviderKind) => ChatMessage[];
  /** Mensagens para o provedor: prompt do sistema e histórico no orçamento, contextos embrulhados. */
  prepare: (history: readonly ChatMessage[], kind: ProviderKind) => ChatMessage[];
  /** Início fixo do pedido local (ferramentas e prompt do sistema), para o Model Manager aquecer. */
  prefix: () => PromptPrefix;
  /** Recomeça a sessão: o prompt do sistema é recalculado na próxima mensagem. */
  reset: () => void;
  lastReferences: () => readonly ContextReference[] | null;
}>;

function formatMemories(memories: readonly MemoryRecord[]): string {
  return memories.map((memory) => `- (${memory.kind}) ${memory.text}`).join("\n");
}

type PromptParts = Readonly<{ overview: string; memories: readonly MemoryRecord[] }>;

function buildSystemPrompt(basePrompt: string, parts: PromptParts): string {
  const sections = [basePrompt];
  if (parts.overview.trim() !== "") sections.push(`## Visão do projeto\n${parts.overview.trim()}`);
  if (parts.memories.length > 0) {
    sections.push(`## Memórias confirmadas\n${formatMemories(parts.memories)}`);
  }
  return sections.join("\n\n");
}

export function createContextSession(options: ContextSessionOptions): ContextSession {
  const { memory, workspace, bus } = options;
  const engine = options.automaticContext === false ? undefined : options.engine;
  const contextTokens = options.contextTokens ?? DEFAULT_LOCAL_CONTEXT_TOKENS;
  const overviewTokens = Math.floor(contextTokens * OVERVIEW_FRACTION);
  const retrievedTokens = Math.floor(contextTokens * RETRIEVED_FRACTION);
  const toolSpecTokens = estimateTokens(JSON.stringify(options.registry.specs()));
  let systemPrompt: string | null = null;
  let references: readonly ContextReference[] | null = null;

  function resolveSystemPrompt(): string {
    if (systemPrompt !== null) return systemPrompt;
    const overview = engine?.overview(overviewTokens) ?? "";
    const memories = memory?.listForPrompt(workspace, PROMPT_MEMORY_LIMIT) ?? [];
    const prompt = buildSystemPrompt(options.basePrompt, { overview, memories });
    // Índice vazio agora: não fixa o prompt, para a próxima mensagem tentar de novo.
    if (!engine || engine.stats().chunks > 0) systemPrompt = prompt;
    return prompt;
  }

  async function retrieve(query: string): Promise<string> {
    if (!engine) return "";
    let assembled: AssembledContext;
    try {
      assembled = await engine.assemble(query, retrievedTokens);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      bus.emit({ type: "status", message: `Contexto indisponível neste turno: ${reason}` });
      return "";
    }
    references = assembled.references;
    const hasText = assembled.text !== "";
    if (hasText || assembled.references.length > 0 || assembled.warnings.length > 0) {
      bus.emit({
        type: "context.retrieved",
        query,
        references: assembled.references,
        tokens: assembled.tokens,
        warnings: assembled.warnings,
        // Gravado na sessão para o /resume reconstruir o mesmo prompt (ADR 0009).
        ...(hasText ? { text: assembled.text } : {}),
      });
    }
    return assembled.text;
  }

  /**
   * Os contextos recuperados (antigos e o atual) já estão nas mensagens: o que sobra fora delas é
   * o sistema, as ferramentas, a saída e a mesma folga da janela que o laço usa a cada passo.
   */
  function historyBudget(kind: ProviderKind, system: string): number {
    if (kind === "remote") return REMOTE_HISTORY_TOKENS;
    const safety = Math.ceil(contextTokens * WINDOW_SAFETY_FRACTION);
    const fixed = estimateTokens(system) + toolSpecTokens + LOCAL_MAX_OUTPUT_TOKENS + safety;
    return Math.max(0, contextTokens - fixed);
  }

  return {
    attachContext: async (history) => {
      const last = history.at(-1);
      if (last?.role !== "user" || last.retrievedContext !== undefined) return [...history];
      return withContextOnLastUser(history, await retrieve(last.content));
    },
    trimContexts: (history, kind) =>
      trimOldContexts(history, historyBudget(kind, resolveSystemPrompt())),
    prepare: (history, kind) => {
      const system = resolveSystemPrompt();
      const fitted = fitHistoryToBudget(history, historyBudget(kind, system));
      return [{ role: "system", content: system }, ...embedRetrievedContexts(fitted)];
    },
    prefix: () => ({ system: resolveSystemPrompt(), tools: options.registry.specs() }),
    reset: () => {
      systemPrompt = null;
      references = null;
    },
    lastReferences: () => references,
  };
}
