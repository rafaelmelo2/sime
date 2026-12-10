import { expect, test } from "bun:test";
import { parseSse } from "../../src/providers/sse.ts";
import { collect } from "../helpers.ts";

function streamOf(...chunks: string[]): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      controller.close();
    },
  });
}

test("junta data de várias linhas, lê event e ignora comentários", async () => {
  const messages = await collect(
    parseSse(streamOf(": oi\nevent: x\ndata: a\ndata: b\n\ndata: c\n\n")),
  );
  expect(messages).toEqual([
    { event: "x", data: "a\nb" },
    { event: "message", data: "c" },
  ]);
});

test("aceita chunks partidos no meio de linha e CRLF, e mensagem final sem linha em branco", async () => {
  const messages = await collect(parseSse(streamOf("da", "ta: um\r", "\n\r\ndata: do", "is")));
  expect(messages.map((m) => m.data)).toEqual(["um", "dois"]);
});
