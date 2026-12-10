import type { FetchFn } from "./download.ts";

const MODELS_URL = "https://api.anthropic.com/v1/models";
const ANTHROPIC_VERSION = "2023-06-01";
const HTTP_OK = 200;
const INVALID_KEY_STATUSES: readonly number[] = [401, 403];
const CTRL_C = "\u0003";
const BACKSPACE = "\u007f";

/** true = válida, false = rejeitada. Outro status ou falha de rede lança erro. Não consome tokens. */
export async function validateAnthropicKey(
  key: string,
  fetchFn: FetchFn = fetch,
): Promise<boolean> {
  const response = await fetchFn(MODELS_URL, {
    headers: { "x-api-key": key, "anthropic-version": ANTHROPIC_VERSION },
  });
  if (response.status === HTTP_OK) return true;
  if (INVALID_KEY_STATUSES.includes(response.status)) return false;
  throw new Error(`Validação da chave falhou: status ${response.status}, esperado 200, 401 ou 403`);
}

type KeyReader = Readonly<{ buffer: string; done: boolean }>;

function applyKeystroke(buffer: string, char: string): KeyReader {
  if (char === "\r" || char === "\n") return { buffer, done: true };
  if (char === CTRL_C) throw new Error("Entrada cancelada pelo usuário");
  if (char === BACKSPACE) return { buffer: buffer.slice(0, -1), done: false };
  return { buffer: buffer + char, done: false };
}

/** Lê uma linha do TTY sem ecoar. */
export function promptSecret(question: string): Promise<string> {
  const input = process.stdin;
  if (!input.isTTY) {
    return Promise.reject(new Error("promptSecret exige um terminal interativo (TTY)"));
  }
  process.stdout.write(question);
  return new Promise((resolve, reject) => {
    let buffer = "";
    const finish = (action: () => void) => {
      input.off("data", onData);
      input.setRawMode(false);
      input.pause();
      process.stdout.write("\n");
      action();
    };
    const onData = (chunk: Buffer) => {
      try {
        for (const char of chunk.toString("utf8")) {
          const state = applyKeystroke(buffer, char);
          buffer = state.buffer;
          if (state.done) return finish(() => resolve(buffer));
        }
      } catch (error) {
        finish(() => reject(error));
      }
    };
    input.setRawMode(true);
    input.resume();
    input.on("data", onData);
  });
}
