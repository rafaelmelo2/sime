import { z } from "zod";

export const JSON_RPC_METHOD_NOT_FOUND = -32601;

const idSchema = z.union([z.number(), z.string()]);

/** Qualquer linha válida de JSON-RPC 2.0 vinda do servidor; o resto é descartado. */
const incomingSchema = z.object({
  id: idSchema.nullish(),
  method: z.string().optional(),
  result: z.unknown().optional(),
  error: z.object({ code: z.number(), message: z.string() }).optional(),
});

export type RpcId = number | string;

export type IncomingMessage =
  | Readonly<{ kind: "response"; id: RpcId; result: unknown }>
  | Readonly<{ kind: "error"; id: RpcId; code: number; message: string }>
  | Readonly<{ kind: "request"; id: RpcId; method: string }>
  | Readonly<{ kind: "notification"; method: string }>;

/** Linha ilegível ou fora do protocolo vira `undefined`: o stdout do servidor é dado não confiável. */
export function parseIncomingLine(line: string): IncomingMessage | undefined {
  let json: unknown;
  try {
    json = JSON.parse(line);
  } catch {
    return undefined;
  }
  const parsed = incomingSchema.safeParse(json);
  if (!parsed.success) return undefined;
  return classify(parsed.data);
}

function classify(message: z.infer<typeof incomingSchema>): IncomingMessage | undefined {
  const { id, method, error } = message;
  if (method !== undefined) {
    return id == null ? { kind: "notification", method } : { kind: "request", id, method };
  }
  if (id == null) return undefined;
  if (error) return { kind: "error", id, code: error.code, message: error.message };
  return { kind: "response", id, result: message.result };
}

export function encodeMessage(message: Readonly<Record<string, unknown>>): string {
  return `${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`;
}

export class RpcError extends Error {
  constructor(
    message: string,
    readonly code?: number,
  ) {
    super(message);
    this.name = "RpcError";
  }
}
