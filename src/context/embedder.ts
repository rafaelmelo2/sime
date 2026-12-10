import { z } from "zod";
import { assertResponseOk } from "../providers/http.ts";
import type { Embedder } from "./types.ts";

export const EMBED_BATCH_SIZE = 16;
/** Prefixo de instrução do Qwen3-Embedding: só a consulta o leva, documentos vão crus. */
export const QUERY_INSTRUCTION =
  "Instruct: Given a search query about a software project, retrieve relevant code or documentation passages\nQuery: ";

const EmbeddingsResponseSchema = z.object({
  data: z.array(z.object({ index: z.number().int().optional(), embedding: z.array(z.number()) })),
});

export type LlamaEmbedderOptions = Readonly<{ baseUrl: string; dimensions: number }>;

function normalize(values: readonly number[]): Float32Array {
  const norm = Math.sqrt(values.reduce((sum, value) => sum + value * value, 0));
  if (norm === 0) throw new Error("Embedding com norma zero; esperado um vetor não nulo");
  return Float32Array.from(values, (value) => value / norm);
}

async function requestBatch(
  options: LlamaEmbedderOptions,
  inputs: readonly string[],
  signal: AbortSignal | undefined,
): Promise<Float32Array[]> {
  const response = await fetch(`${options.baseUrl}/v1/embeddings`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ input: inputs }),
    ...(signal ? { signal } : {}),
  });
  await assertResponseOk(response, "llama-server /v1/embeddings");
  const parsed = EmbeddingsResponseSchema.parse(await response.json());
  if (parsed.data.length !== inputs.length) {
    throw new Error(
      `Embeddings: recebidos ${parsed.data.length} vetores; esperado ${inputs.length}`,
    );
  }
  // O servidor pode devolver fora de ordem; `index` é a fonte da verdade quando existe.
  const ordered = [...parsed.data].sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
  return ordered.map((item) => {
    if (item.embedding.length !== options.dimensions) {
      throw new Error(
        `Embedding com ${item.embedding.length} dimensões; esperado ${options.dimensions}`,
      );
    }
    return normalize(item.embedding);
  });
}

export function createLlamaEmbedder(options: LlamaEmbedderOptions): Embedder {
  return {
    dimensions: options.dimensions,
    async embedDocuments(texts, signal) {
      const vectors: Float32Array[] = [];
      for (let start = 0; start < texts.length; start += EMBED_BATCH_SIZE) {
        const batch = texts.slice(start, start + EMBED_BATCH_SIZE);
        vectors.push(...(await requestBatch(options, batch, signal)));
      }
      return vectors;
    },
    async embedQuery(text, signal) {
      const [vector] = await requestBatch(options, [`${QUERY_INSTRUCTION}${text}`], signal);
      if (!vector) throw new Error("Embedding da consulta ausente na resposta");
      return vector;
    },
  };
}
