export type SseMessage = Readonly<{ event: string; data: string }>;

const DEFAULT_EVENT = "message";
const LINE_BREAK = /\r\n|\n|\r/;

type Pending = { event: string; dataLines: string[] };

function applyLine(line: string, pending: Pending): void {
  if (line === "" || line.startsWith(":")) return;
  const colon = line.indexOf(":");
  const field = colon === -1 ? line : line.slice(0, colon);
  const raw = colon === -1 ? "" : line.slice(colon + 1);
  const value = raw.startsWith(" ") ? raw.slice(1) : raw;
  if (field === "event") pending.event = value;
  else if (field === "data") pending.dataLines.push(value);
}

/** Parser de Server-Sent Events: uma mensagem por linha em branco. */
export async function* parseSse(stream: ReadableStream<Uint8Array>): AsyncGenerator<SseMessage> {
  const decoder = new TextDecoder();
  let carry = "";
  let pending: Pending = { event: DEFAULT_EVENT, dataLines: [] };
  const flush = (): SseMessage | null => {
    const message =
      pending.dataLines.length > 0
        ? { event: pending.event, data: pending.dataLines.join("\n") }
        : null;
    pending = { event: DEFAULT_EVENT, dataLines: [] };
    return message;
  };
  for await (const chunk of stream) {
    carry += decoder.decode(chunk, { stream: true });
    const lines = carry.split(LINE_BREAK);
    // O último pedaço pode estar incompleto (ou um \r\n partido ao meio).
    carry = lines.pop() ?? "";
    for (const line of lines) {
      if (line !== "") applyLine(line, pending);
      else {
        const message = flush();
        if (message) yield message;
      }
    }
  }
  applyLine(carry + decoder.decode(), pending);
  const last = flush();
  if (last) yield last;
}
