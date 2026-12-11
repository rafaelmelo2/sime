import { CANCELLED_EVENT } from "../providers/http.ts";
import { LOCAL_MAX_OUTPUT_TOKENS } from "../providers/limits.ts";
import { createOpenAICompatibleProvider } from "../providers/openai-compatible.ts";
import type { ChatRequest, ModelProvider, ProviderStreamEvent } from "../providers/types.ts";
import type { ModelManager, ModelSlot } from "./model-manager.ts";
import { QWEN_NON_THINKING_SAMPLING } from "./qwen-sampling.ts";

const ID_PREFIX_BY_SLOT = { primary: "local", strong: "strong", long: "long" } as const;

export type ManagedProviderOptions = Readonly<{
  manager: ModelManager;
  slot: ModelSlot;
  sampling?: typeof QWEN_NON_THINKING_SAMPLING;
}>;

/**
 * Provedor local cujo servidor é do Model Manager: cada chamada garante o slot carregado
 * e delega ao provedor openai-compatível do endereço atual (recriado quando o servidor muda).
 */
export function createManagedProvider(options: ManagedProviderOptions): ModelProvider {
  const { manager, slot } = options;
  const sampling = options.sampling ?? QWEN_NON_THINKING_SAMPLING;
  const modelId = manager.modelIdOf(slot);
  const id = `${ID_PREFIX_BY_SLOT[slot]}:${modelId}`;
  let current: { baseUrl: string; provider: ModelProvider } | undefined;

  function delegateFor(baseUrl: string): ModelProvider {
    if (current?.baseUrl === baseUrl) return current.provider;
    const provider = createOpenAICompatibleProvider({
      id,
      baseUrl,
      model: modelId,
      thinking: "off",
      sampling,
    });
    current = { baseUrl, provider };
    return provider;
  }

  /**
   * Entra na fila (aninhado no turno da própria tela não espera de novo), garante o slot e
   * relê o endereço a cada pedido: outra tela pode ter trocado o servidor entre um passo e outro.
   */
  async function* streamChat(request: ChatRequest): AsyncGenerator<ProviderStreamEvent> {
    let leave: () => void;
    try {
      leave = await manager.beginTurn(request.signal);
    } catch (error) {
      if (request.signal.aborted) return yield CANCELLED_EVENT;
      throw error;
    }
    try {
      const { baseUrl } = await manager.acquire(slot);
      // Conversa desta tela no slot (restaurada do disco se outra estava lá), ADR 0009.
      await manager.prepareSlot(request.signal);
      if (request.signal.aborted) return yield CANCELLED_EVENT;
      yield* delegateFor(baseUrl).streamChat(request);
    } finally {
      leave();
    }
  }

  return {
    id,
    kind: "local",
    maxOutputTokens: LOCAL_MAX_OUTPUT_TOKENS,
    contextTokens: manager.contextTokensOf(slot),
    unavailableReason: () => manager.unavailableReason(slot),
    streamChat,
  };
}
