import { chmod, mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import type { SimePaths } from "./paths.ts";
import {
  type Credentials,
  CredentialsSchema,
  type SimeConfig,
  SimeConfigSchema,
} from "./schema.ts";

export const ANTHROPIC_KEY_ENV = "ANTHROPIC_API_KEY";
const PRIVATE_FILE_MODE = 0o600;

function isMissingFile(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "ENOENT";
}

async function readTextIfExists(file: string): Promise<string | undefined> {
  try {
    return await readFile(file, "utf8");
  } catch (error) {
    if (isMissingFile(error)) return undefined;
    throw error;
  }
}

function parseJson(text: string, file: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`Arquivo ${file} não é um JSON válido. Corrija ou apague e rode: sime setup`);
  }
}

/** Devolve undefined se o config.json ainda não existe. */
export async function loadConfig(paths: SimePaths): Promise<SimeConfig | undefined> {
  const text = await readTextIfExists(paths.configFile);
  if (text === undefined) return undefined;
  const parsed = SimeConfigSchema.safeParse(parseJson(text, paths.configFile));
  if (!parsed.success) {
    throw new Error(
      `Config inválida em ${paths.configFile}: ${parsed.error.message}. Rode: sime setup`,
    );
  }
  return parsed.data;
}

export async function saveConfig(paths: SimePaths, config: SimeConfig): Promise<void> {
  const valid = SimeConfigSchema.parse(config);
  await mkdir(dirname(paths.configFile), { recursive: true });
  await writeFile(paths.configFile, `${JSON.stringify(valid, null, 2)}\n`);
}

/** A variável de ambiente tem precedência sobre o arquivo (ADR 0002). */
export async function loadCredentials(
  paths: SimePaths,
  env: Record<string, string | undefined>,
): Promise<Credentials | undefined> {
  const fromEnv = env[ANTHROPIC_KEY_ENV];
  if (fromEnv) return { anthropicApiKey: fromEnv };
  const text = await readTextIfExists(paths.credentialsFile);
  if (text === undefined) return undefined;
  const parsed = CredentialsSchema.safeParse(parseJson(text, paths.credentialsFile));
  if (!parsed.success) {
    throw new Error(`Credenciais inválidas em ${paths.credentialsFile}. Rode: sime setup`);
  }
  return parsed.data;
}

/** Cria com 0600 e reafirma com chmod, pois o mode do open não vale se o arquivo já existia. */
export async function saveCredentials(paths: SimePaths, credentials: Credentials): Promise<void> {
  const valid = CredentialsSchema.parse(credentials);
  await mkdir(dirname(paths.credentialsFile), { recursive: true });
  await writeFile(paths.credentialsFile, `${JSON.stringify(valid)}\n`, {
    mode: PRIVATE_FILE_MODE,
  });
  await chmod(paths.credentialsFile, PRIVATE_FILE_MODE);
}
