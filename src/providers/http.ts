import type { ProviderStreamEvent } from "./types.ts";

const ERROR_BODY_SNIPPET_CHARS = 300;

export type FetchFunction = (url: string, init: RequestInit) => Promise<Response>;

export function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === "AbortError";
}

/** Falha HTTP: status e trecho curto do corpo, sem nunca repetir a chave. */
export async function assertResponseOk(
  response: Response,
  label: string,
  secrets: readonly string[] = [],
): Promise<void> {
  if (response.ok) return;
  let snippet = (await response.text()).slice(0, ERROR_BODY_SNIPPET_CHARS);
  for (const secret of secrets) snippet = snippet.split(secret).join("[segredo omitido]");
  throw new Error(`${label} respondeu HTTP ${response.status}: ${snippet}`);
}

export const CANCELLED_EVENT: ProviderStreamEvent = {
  kind: "done",
  stopReason: "cancelled",
  usage: { inputTokens: 0, outputTokens: 0, cacheWriteTokens: 0, cacheReadTokens: 0 },
};
