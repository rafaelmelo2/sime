/** Formato interno de conversa, neutro entre llama-server (OpenAI-compatível) e Anthropic. */
export type ToolCall = Readonly<{ id: string; name: string; input: unknown }>;

/**
 * Raciocínio do provedor remoto, opaco ao núcleo: precisa voltar inalterado na mensagem
 * assistant seguinte, na mesma posição, para o laço de ferramentas continuar válido.
 */
export type ReasoningBlock = Readonly<{
  provider: "anthropic";
  block:
    | Readonly<{ type: "thinking"; thinking: string; signature: string }>
    | Readonly<{ type: "redacted_thinking"; data: string }>;
}>;

export type ChatMessage =
  | { role: "system"; content: string }
  | {
      role: "user";
      content: string;
      /**
       * Contexto recuperado do projeto para esta mensagem (ADR 0009). Fica no histórico para o
       * prompt não mudar no meio entre turnos; só o harness o lê e o embrulha no `content`
       * antes do provedor.
       */
      retrievedContext?: string;
    }
  | {
      role: "assistant";
      content: string;
      toolCalls: readonly ToolCall[];
      reasoning?: readonly ReasoningBlock[];
    }
  | { role: "tool"; toolCallId: string; toolName: string; content: string; isError: boolean };

/** Ferramenta como o modelo a enxerga: nome, descrição e JSON Schema da entrada. */
export type ToolSpec = Readonly<{
  name: string;
  description: string;
  inputSchema: Readonly<Record<string, unknown>>;
}>;

export type StopReason = "end_turn" | "tool_use" | "max_tokens" | "cancelled";

export type ProviderStreamEvent =
  | { kind: "text"; text: string }
  | { kind: "tool_call"; call: ToolCall }
  | { kind: "reasoning"; block: ReasoningBlock }
  /** Pedaço do raciocínio em streaming, só para exibir; o bloco completo vem em `reasoning`. */
  | { kind: "reasoning_delta"; text: string }
  /** Quanto do prompt o servidor local já leu (prefill), só para a tela mostrar progresso. */
  | { kind: "prompt_progress"; processed: number; total: number }
  | { kind: "done"; stopReason: StopReason; usage: TokenUsage };

/** Cache de prompt: leitura e escrita são tokens de entrada cobrados à parte (0 no modelo local). */
export type TokenUsage = Readonly<{
  inputTokens: number;
  outputTokens: number;
  cacheWriteTokens: number;
  cacheReadTokens: number;
}>;

/** Início fixo do pedido local (ferramentas e prompt do sistema), que o Model Manager aquece. */
export type PromptPrefix = Readonly<{ system: string; tools: readonly ToolSpec[] }>;

/** Saída estruturada: o servidor local converte o JSON Schema em gramática; Anthropic ignora. */
export type ResponseFormat = Readonly<{ name: string; schema: Readonly<Record<string, unknown>> }>;

export type ChatRequest = Readonly<{
  messages: readonly ChatMessage[];
  tools: readonly ToolSpec[];
  maxOutputTokens: number;
  responseFormat?: ResponseFormat;
  signal: AbortSignal;
}>;

/** Provedor de modelo (SPEC §12): local ou remoto, sempre com streaming. */
export type ModelProvider = Readonly<{
  id: string;
  kind: "local" | "remote";
  /** Teto de tokens de saída por passo; no remoto o raciocínio conta dentro dele. */
  maxOutputTokens: number;
  /** Janela do modelo local; com ela o laço ajusta as mensagens a cada passo. Remoto omite. */
  contextTokens?: number;
  /** Motivo pelo qual o provedor não pode ser usado agora (ex.: RAM curta); null ou ausente = pode. */
  unavailableReason?: () => Promise<string | null>;
  streamChat: (request: ChatRequest) => AsyncIterable<ProviderStreamEvent>;
}>;
