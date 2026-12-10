import { z } from "zod";

/** Teto de contexto padrão do modelo local (ADR 0002): cabe em 4 GB com KV q8_0. */
export const DEFAULT_LOCAL_CONTEXT_TOKENS = 16_384;

export const RuntimeVariantSchema = z.enum(["cuda-12.8", "cuda-13.5", "vulkan", "cpu"]);
export type RuntimeVariant = z.infer<typeof RuntimeVariantSchema>;

export const LocalModelConfigSchema = z.object({
  id: z.string().min(1),
  file: z.string().min(1),
  contextTokens: z.number().int().positive(),
  gpuLayers: z.number().int().min(-1),
});
export type LocalModelConfig = z.infer<typeof LocalModelConfigSchema>;

export const SimeConfigSchema = z.object({
  version: z.literal(1),
  runtime: z.object({
    build: z.string().min(1),
    variant: RuntimeVariantSchema,
    serverBinary: z.string().min(1),
  }),
  localModel: LocalModelConfigSchema,
  remote: z.object({
    provider: z.literal("anthropic"),
    model: z.string().min(1),
  }),
  permissions: z.object({
    /** Pastas que o sime pode ler além do workspace atual. */
    extraReadRoots: z.array(z.string()).default([]),
  }),
});
export type SimeConfig = z.infer<typeof SimeConfigSchema>;

export const CredentialsSchema = z.object({
  anthropicApiKey: z.string().min(1),
});
export type Credentials = z.infer<typeof CredentialsSchema>;
