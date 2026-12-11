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

/** Sem uso por este tempo, o servidor de chat é desligado para liberar a VRAM (ADR 0008). */
export const DEFAULT_IDLE_UNLOAD_SECONDS = 30;
/** Pedidos atendidos ao mesmo tempo pelo servidor de chat; nunca sobe sozinho (ADR 0008). */
export const DEFAULT_PARALLEL_SLOTS = 1;
export const MAX_PARALLEL_SLOTS = 4;
/** Teto da pasta do cache do prompt em GiB (ADR 0009); os arquivos usados há mais tempo saem. */
export const DEFAULT_PROMPT_CACHE_MAX_GIB = 3;

/** Campos que só valem para o modelo principal: ociosidade, paralelismo e cache do prompt. */
export const PrimaryModelConfigSchema = LocalModelConfigSchema.extend({
  /** 0 desliga o descarregamento por ociosidade. */
  idleUnloadSeconds: z.number().int().min(0).default(DEFAULT_IDLE_UNLOAD_SECONDS),
  parallelSlots: z.number().int().min(1).max(MAX_PARALLEL_SLOTS).default(DEFAULT_PARALLEL_SLOTS),
  /** Ausente = `DEFAULT_PROMPT_CACHE_MAX_GIB`. */
  promptCacheMaxGiB: z.number().positive().optional(),
});
export type PrimaryModelConfig = z.infer<typeof PrimaryModelConfigSchema>;

/**
 * Onde roda o modelo de embedding (ADR 0008). `gpu`: todas as camadas na GPU, com volta
 * à CPU quando a VRAM livre na hora não comporta. `cpu`: GPU escondida do processo (GPU de
 * 4 GB ou menos, ou sem NVIDIA). `gpu-assist` é o valor antigo da Fase 2 e vale como `gpu`.
 */
export const EmbeddingDeviceSchema = z.enum(["cpu", "gpu", "gpu-assist"]);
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

/**
 * Arquitetura da conversa principal (ADR 0011): `orchestrator` = orquestrador enxuto que junta
 * contexto e delega aos especialistas; `single` = a conversa com todas as ferramentas (ADR 0004).
 */
export const HarnessModeSchema = z.enum(["orchestrator", "single"]);
export type HarnessMode = z.infer<typeof HarnessModeSchema>;
export const DEFAULT_HARNESS_MODE: HarnessMode = "single";

export const SimeConfigSchema = z.object({
  version: z.literal(1),
  runtime: z.object({
    build: z.string().min(1),
    variant: RuntimeVariantSchema,
    serverBinary: z.string().min(1),
  }),
  localModel: PrimaryModelConfigSchema,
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
  /** Ausente = `DEFAULT_HARNESS_MODE`. */
  harness: z.object({ mode: HarnessModeSchema.default(DEFAULT_HARNESS_MODE) }).optional(),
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
