import { expect, test } from "bun:test";
import { createIdleEmbedder, type EmbeddingRuntime } from "../../src/context/embedding-runtime.ts";

function setup(startFails = false) {
  const state = { starts: 0, stops: 0 };
  const idle = createIdleEmbedder({
    dimensions: 2,
    idleMs: 30,
    start: async (): Promise<EmbeddingRuntime> => {
      state.starts++;
      if (startFails) throw new Error("sem binário");
      return {
        embedder: {
          dimensions: 2,
          embedDocuments: async (texts) => texts.map(() => new Float32Array([1, 0])),
          embedQuery: async () => new Float32Array([0, 1]),
        },
        stop: async () => {
          state.stops++;
        },
      };
    },
  });
  return { idle, state };
}

test("não sobe nada até o primeiro uso", () => {
  const { state } = setup();
  expect(state.starts).toBe(0);
});

test("usos simultâneos compartilham uma única subida", async () => {
  const { idle, state } = setup();
  await Promise.all([idle.embedder.embedQuery("a"), idle.embedder.embedDocuments(["b"])]);
  expect(state.starts).toBe(1);
  await idle.stop();
});

test("desliga após a ociosidade e sobe de novo no uso seguinte", async () => {
  const { idle, state } = setup();
  await idle.embedder.embedQuery("a");
  await Bun.sleep(100);
  expect(state.stops).toBe(1);
  await idle.embedder.embedQuery("b");
  expect(state.starts).toBe(2);
  await idle.stop();
  expect(state.stops).toBe(2);
});

test("stop sem uso não faz nada e stop depois de ocioso não desliga duas vezes", async () => {
  const { idle, state } = setup();
  await idle.stop();
  expect(state.stops).toBe(0);
  await idle.embedder.embedQuery("a");
  await Bun.sleep(100);
  await idle.stop();
  expect(state.stops).toBe(1);
});

test("falha na subida não fica em cache", async () => {
  const { idle, state } = setup(true);
  await expect(idle.embedder.embedQuery("a")).rejects.toThrow("sem binário");
  await expect(idle.embedder.embedQuery("a")).rejects.toThrow("sem binário");
  expect(state.starts).toBe(2);
});
