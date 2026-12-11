import { mkdir, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { z } from "zod";
import type { SimePaths } from "../config/paths.ts";
import {
  EmbeddingConfigSchema,
  LocalModelConfigSchema,
  RuntimeVariantSchema,
} from "../config/schema.ts";

export const SETUP_STEPS = [
  "runtime",
  "model",
  "download",
  "embedding",
  "strong",
  "credentials",
  "directories",
  "knowledge",
  "config",
  "smoke",
  "browser",
] as const;
export const SetupStepSchema = z.enum(SETUP_STEPS);
export type SetupStep = z.infer<typeof SetupStepSchema>;

/**
 * Versão das regras que escolhem janela e device dos embeddings. Subiu para 2
 * com o ADR 0008 (embeddings na GPU acima de 4 GB, janela descontando o
 * espaço deles): estado de versão anterior refaz essas escolhas.
 */
export const SETUP_RULES_VERSION = 2;

export const SetupStateSchema = z.object({
  version: z.literal(1),
  rulesVersion: z.number().int().positive().optional(),
  completed: z.array(SetupStepSchema),
  variant: RuntimeVariantSchema.optional(),
  serverBinary: z.string().optional(),
  localModel: LocalModelConfigSchema.optional(),
  embedding: EmbeddingConfigSchema.optional(),
  strongLocalModel: LocalModelConfigSchema.optional(),
});
export type SetupState = z.infer<typeof SetupStateSchema>;

export const EMPTY_SETUP_STATE: SetupState = { version: 1, completed: [] };

/** Estado ilegível recomeça do zero: todas as etapas são idempotentes. */
export async function loadSetupState(paths: SimePaths): Promise<SetupState> {
  try {
    const raw = await Bun.file(paths.setupStateFile).json();
    return SetupStateSchema.parse(raw);
  } catch {
    return EMPTY_SETUP_STATE;
  }
}

export async function saveSetupState(paths: SimePaths, state: SetupState): Promise<void> {
  await mkdir(dirname(paths.setupStateFile), { recursive: true });
  await writeFile(paths.setupStateFile, `${JSON.stringify(state, null, 2)}\n`);
}
