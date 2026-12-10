import { z } from "zod";
import type { ChatMessage, ModelProvider } from "./types.ts";

const MAX_ERROR_TEXT_CHARS = 500;
const MAX_ATTEMPTS = 2;

export type StructuredRequest<T> = Readonly<{
  provider: ModelProvider;
  messages: readonly ChatMessage[];
  schema: z.ZodType<T>;
  name: string;
  maxOutputTokens: number;
  signal: AbortSignal;
}>;

type Attempt<T> = { ok: true; value: T } | { ok: false; text: string; reason: string };

async function collectText<T>(request: StructuredRequest<T>, messages: readonly ChatMessage[]) {
  const { $schema: _schema, ...schema } = z.toJSONSchema(request.schema, { io: "output" });
  let text = "";
  const stream = request.provider.streamChat({
    messages,
    tools: [],
    maxOutputTokens: request.maxOutputTokens,
    responseFormat: { name: request.name, schema },
    signal: request.signal,
  });
  for await (const event of stream) {
    if (event.kind === "text") text += event.text;
    if (event.kind === "done" && event.stopReason === "cancelled")
      throw new Error(`Saída estruturada "${request.name}" cancelada.`);
  }
  return text;
}

/** Alguns modelos embrulham o JSON em cerca de código; tiramos só isso. */
function stripCodeFence(text: string): string {
  const match = text.trim().match(/^```(?:json)?\s*([\s\S]*?)\s*```$/);
  return match?.[1] ?? text.trim();
}

function parseText<T>(text: string, schema: z.ZodType<T>): Attempt<T> {
  let json: unknown;
  try {
    json = JSON.parse(stripCodeFence(text));
  } catch (error) {
    return { ok: false, text, reason: `JSON inválido: ${(error as Error).message}` };
  }
  const parsed = schema.safeParse(json);
  if (parsed.success) return { ok: true, value: parsed.data };
  const issues = parsed.error.issues.map((i) => `${i.path.join(".") || "(raiz)"}: ${i.message}`);
  return { ok: false, text, reason: `JSON não confere com o schema: ${issues.join("; ")}` };
}

function retryMessages(messages: readonly ChatMessage[], failed: { text: string; reason: string }) {
  return [
    ...messages,
    { role: "assistant" as const, content: failed.text, toolCalls: [] },
    {
      role: "user" as const,
      content: `Sua resposta foi rejeitada. ${failed.reason}\nResponda de novo, só com o JSON válido.`,
    },
  ];
}

/** Pede JSON ao modelo, valida com zod e tenta mais uma vez mandando o erro de volta. */
export async function completeStructured<T>(request: StructuredRequest<T>): Promise<T> {
  let messages = request.messages;
  let last: Extract<Attempt<T>, { ok: false }> | undefined;
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    const text = await collectText(request, messages);
    const result = parseText(text, request.schema);
    if (result.ok) return result.value;
    last = result;
    messages = retryMessages(request.messages, result);
  }
  const shown = (last?.text ?? "").slice(0, MAX_ERROR_TEXT_CHARS);
  throw new Error(
    `Saída estruturada "${request.name}" inválida após ${MAX_ATTEMPTS} tentativas: ${last?.reason}. Texto recebido: ${shown}`,
  );
}
