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
  /** Janela do modo longo (KV na RAM, mais lento); ausente ou <= contextTokens = sem modo longo. */
  longContextTokens: z.number().int().positive().optional(),
});
export type LocalModelConfig = z.infer<typeof LocalModelConfigSchema>;

/** Modelo de embedding da busca vetorial; ausente em configs anteriores à Fase 2. */
/**
 * `cpu` esconde a GPU do processo (0 MiB de VRAM, ~4,6x mais lento);
 * `gpu-assist` mantém `-ngl 0` com a GPU visível (~244 MiB de VRAM). Medido na Fase 2.
 */
export const EmbeddingDeviceSchema = z.enum(["cpu", "gpu-assist"]);
export type EmbeddingDevice = z.infer<typeof EmbeddingDeviceSchema>;

export const EmbeddingConfigSchema = z.object({
  id: z.string().min(1),
  file: z.string().min(1),
  device: EmbeddingDeviceSchema.default("cpu"),
});
export type EmbeddingConfig = z.infer<typeof EmbeddingConfigSchema>;

/** Esforço de raciocínio do Opus 5.5 (`output_config.effort`). */
export const RemoteEffortSchema = z.enum(["low", "medium", "high", "xhigh", "max"]);
export type RemoteEffort = z.infer<typeof RemoteEffortSchema>;

/** Envio de dados à nuvem (SPEC §14): `ask` pede uma vez por sessão; `deny` bloqueia a escalada. */
export const CloudConsentSchema = z.enum(["ask", "allow", "deny"]);
export type CloudConsent = z.infer<typeof CloudConsentSchema>;

export const SimeConfigSchema = z.object({
  version: z.literal(1),
  runtime: z.object({
    build: z.string().min(1),
    variant: RuntimeVariantSchema,
    serverBinary: z.string().min(1),
  }),
  localModel: LocalModelConfigSchema,
  /** Modelo local maior, carregado sob demanda pelo Model Manager (SPEC §6.2); ausente = só o principal. */
  strongLocalModel: LocalModelConfigSchema.optional(),
  embedding: EmbeddingConfigSchema.optional(),
  remote: z.object({
    provider: z.literal("anthropic"),
    model: z.string().min(1),
    /** Padrão nos dois campos mantém válidas as configs anteriores à Fase 4. */
    effort: RemoteEffortSchema.default("high"),
    consent: CloudConsentSchema.default("ask"),
  }),
  /** Busca na web: sem `searxngUrl` a ferramenta `web_search` não existe (SPEC §18, ADR 0006). */
  web: z.object({ searxngUrl: z.url().optional() }).optional(),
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
