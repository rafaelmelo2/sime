import { z } from "zod";

export const MAX_OUTPUT_CHARS = 20_000;

const contentItemSchema = z
  .object({
    type: z.string(),
    text: z.string().optional(),
    mimeType: z.string().optional(),
    uri: z.string().optional(),
    resource: z
      .object({ uri: z.string().optional(), text: z.string().optional() })
      .passthrough()
      .optional(),
  })
  .passthrough();
const callResultSchema = z.object({
  content: z.array(contentItemSchema).default([]),
  isError: z.boolean().optional(),
  structuredContent: z.unknown().optional(),
});

export type CallOutput = Readonly<{ ok: boolean; text: string }>;

function describeItem(item: z.infer<typeof contentItemSchema>): string {
  if (item.type === "text") return item.text ?? "";
  if (item.type === "image") return `[imagem ${item.mimeType ?? "desconhecida"} omitida]`;
  if (item.type === "resource" || item.type === "resource_link") {
    const uri = item.resource?.uri ?? item.uri ?? "sem uri";
    return item.resource?.text ?? `[recurso ${uri}]`;
  }
  return `[conteúdo ${item.type} omitido]`;
}

export function truncateOutput(text: string): string {
  if (text.length <= MAX_OUTPUT_CHARS) return text;
  return `${text.slice(0, MAX_OUTPUT_CHARS)}\n[saída cortada em ${MAX_OUTPUT_CHARS} caracteres]`;
}

/** Converte o resultado de `tools/call` em texto. Lança se o formato fugir do protocolo. */
export function formatCallResult(raw: unknown): CallOutput {
  const parsed = callResultSchema.parse(raw);
  const lines = parsed.content.map(describeItem);
  if (parsed.structuredContent !== undefined) {
    lines.push(JSON.stringify(parsed.structuredContent));
  }
  return { ok: parsed.isError !== true, text: truncateOutput(lines.join("\n")) };
}
