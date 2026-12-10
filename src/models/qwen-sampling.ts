import type { SamplingParameters } from "../providers/openai-compatible.ts";

/** Valores recomendados no card do Qwen3.5 para o modo sem raciocínio. */
export const QWEN_NON_THINKING_SAMPLING: SamplingParameters = {
  temperature: 0.7,
  top_p: 0.8,
  top_k: 20,
  min_p: 0,
  presence_penalty: 1.5,
};
