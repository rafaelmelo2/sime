import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import type { SimePaths } from "../config/paths.ts";
import type { SimeConfig } from "../config/schema.ts";
import { type LlamaServer, startLlamaServer } from "../models/llama-server.ts";
import { createOpenAICompatibleProvider } from "../providers/openai-compatible.ts";
import type { ModelProvider } from "../providers/types.ts";

const LLAMA_SERVER_LOG = "llama-server.log";
const SMOKE_TEST_MAX_TOKENS = 8;

/** Valores recomendados no card do Qwen3.5 para o modo sem raciocínio. */
const QWEN_NON_THINKING_SAMPLING = {
  temperature: 0.7,
  top_p: 0.8,
  top_k: 20,
  min_p: 0,
  presence_penalty: 1.5,
} as const;

/** Sobe o llama-server da config; quem chama é dono do `stop()`. */
export async function startConfiguredServer(
  paths: SimePaths,
  config: SimeConfig,
): Promise<LlamaServer> {
  await mkdir(paths.logs, { recursive: true });
  return startLlamaServer({
    binaryPath: config.runtime.serverBinary,
    modelPath: join(paths.models, config.localModel.file),
    contextTokens: config.localModel.contextTokens,
    gpuLayers: config.localModel.gpuLayers,
    logFile: join(paths.logs, LLAMA_SERVER_LOG),
    role: "chat",
  });
}

export function createLocalProvider(server: LlamaServer): ModelProvider {
  return createOpenAICompatibleProvider({
    id: `local:${server.modelId}`,
    baseUrl: server.baseUrl,
    model: server.modelId,
    thinking: "off",
    sampling: QWEN_NON_THINKING_SAMPLING,
  });
}

/** Teste do setup (SPEC §3.1, etapa 11): sobe o servidor e pede uma resposta curta. */
export async function smokeTestLocalModel(paths: SimePaths, config: SimeConfig): Promise<void> {
  const server = await startConfiguredServer(paths, config);
  try {
    const provider = createLocalProvider(server);
    const stream = provider.streamChat({
      messages: [{ role: "user", content: "Responda só: ok" }],
      tools: [],
      maxOutputTokens: SMOKE_TEST_MAX_TOKENS,
      signal: new AbortController().signal,
    });
    for await (const event of stream) {
      if (event.kind === "done" && event.stopReason === "cancelled")
        throw new Error(
          "Teste do modelo local: resposta cancelada; esperado uma resposta completa",
        );
    }
  } finally {
    await server.stop();
  }
}
