/** Formato interno de conversa, neutro entre llama-server (OpenAI-compatível) e Anthropic. */
export type ToolCall = Readonly<{ id: string; name: string; input: unknown }>;

export type ChatMessage =
  | { role: "system"; content: string }
  | { role: "user"; content: string }
  | { role: "assistant"; content: string; toolCalls: readonly ToolCall[] }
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
  | { kind: "done"; stopReason: StopReason; usage: TokenUsage };

export type TokenUsage = Readonly<{ inputTokens: number; outputTokens: number }>;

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
  streamChat: (request: ChatRequest) => AsyncIterable<ProviderStreamEvent>;
}>;
