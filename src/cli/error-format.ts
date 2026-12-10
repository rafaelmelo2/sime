const RAW_MAX_LENGTH = 300;
const MESSAGE_PATTERN = /"message"\s*:\s*("(?:[^"\\]|\\.)*")/;
const CONTEXT_ERROR_TYPE = "exceed_context_size_error";
const CONTEXT_HINT =
  "O pedido passou da janela do modelo local; aumente contextTokens ou divida a tarefa.";

export type FormattedError = Readonly<{ message: string; hint: string | null }>;

function extractJsonMessage(raw: string): string | null {
  const match = MESSAGE_PATTERN.exec(raw);
  if (!match?.[1]) return null;
  try {
    const parsed: unknown = JSON.parse(match[1]);
    return typeof parsed === "string" ? parsed : null;
  } catch {
    return null;
  }
}

/** Tira o JSON cru do llama-server e deixa só a mensagem, com dica para erro conhecido. */
export function formatErrorMessage(raw: string): FormattedError {
  const extracted = extractJsonMessage(raw);
  const hint = raw.includes(CONTEXT_ERROR_TYPE) ? CONTEXT_HINT : null;
  if (extracted === null) {
    const flat = raw.replace(/\s+/g, " ").trim();
    const message = flat.length > RAW_MAX_LENGTH ? `${flat.slice(0, RAW_MAX_LENGTH - 1)}…` : flat;
    return { message, hint };
  }
  return { message: extracted, hint };
}
