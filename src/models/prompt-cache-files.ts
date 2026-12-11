import { createHash } from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import type { PromptPrefix } from "../providers/types.ts";

/** Conversas guardadas (as mais recentes); as outras são apagadas sozinhas (ADR 0009). */
export const KEPT_CONVERSATIONS = 5;
/**
 * Prefixos aquecidos guardados: o da conversa de cada projeto recente (visão e memórias mudam o
 * prefixo) e o de cada agente (ADR 0011, decisão 6). O teto em bytes continua valendo.
 */
export const KEPT_PREFIXES = 12;
/** Teto padrão da pasta inteira (`localModel.promptCacheMaxGiB`, padrão 3). */
export const DEFAULT_PROMPT_CACHE_MAX_BYTES = 3 * 1024 ** 3;
const HASH_CHARS = 16;
const DIR_MODE = 0o700;
const FILE_MODE = 0o600;
const EXTENSION = ".bin";

export type CacheFileKind = "conv" | "prefix";

/** O que torna o estado salvo do slot válido: outro valor aqui e o arquivo não serve. */
export type CacheIdentity = Readonly<{
  modelFile: string;
  /** sha256 do arquivo do modelo (catálogo); ausente = só o nome do arquivo identifica. */
  modelSha256?: string;
  runtimeBuild: string;
  /** `--ctx-checkpoints`: arquivo salvo com outro limite não é reaproveitado. */
  ctxCheckpoints: number;
  /** Janela por slot (`-c` dividido pelos slots). */
  contextTokens: number;
  kvType: string;
  /** false = KV na RAM (modo longo). */
  kvOffload: boolean;
  slots: number;
  mode: string;
}>;

function shortHash(text: string): string {
  return createHash("sha256").update(text).digest("hex").slice(0, HASH_CHARS);
}

/** Hash curto da identidade, na ordem fixa dos campos. */
export function cacheIdentityHash(identity: CacheIdentity): string {
  const {
    modelFile,
    modelSha256,
    runtimeBuild,
    ctxCheckpoints,
    contextTokens,
    kvType,
    kvOffload,
    slots,
    mode,
  } = identity;
  return shortHash(
    JSON.stringify([
      modelFile,
      modelSha256 ?? "",
      runtimeBuild,
      ctxCheckpoints,
      contextTokens,
      kvType,
      kvOffload,
      slots,
      mode,
    ]),
  );
}

/** Nome sem caminho (o llama-server só aceita nome simples): tipo, identidade e dono. */
export function conversationFileName(identityHash: string, conversationId: string): string {
  return `conv-${identityHash}-${shortHash(conversationId)}${EXTENSION}`;
}

export function prefixFileName(identityHash: string, prefix: PromptPrefix): string {
  return `prefix-${identityHash}-${shortHash(JSON.stringify([prefix.system, prefix.tools]))}${EXTENSION}`;
}

/**
 * Dono do slot durante a execução de um agente: nunca vira arquivo (o estado dele não é salvo),
 * só diz que o slot já tem este prefixo seguido desta tarefa.
 */
export function agentRunHolderName(prefixName: string, runKey: string): string {
  return `run-${shortHash(JSON.stringify([prefixName, runKey]))}`;
}

export function ensureCacheDir(dir: string): void {
  mkdirSync(dir, { recursive: true, mode: DIR_MODE });
  chmodSync(dir, DIR_MODE);
}

export function cacheFileExists(dir: string, name: string): boolean {
  return existsSync(join(dir, name));
}

/** Marca o uso (LRU pela data de modificação) e fecha a permissão do arquivo do servidor. */
export function touchCacheFile(dir: string, name: string, now: number): void {
  const file = join(dir, name);
  try {
    chmodSync(file, FILE_MODE);
    const time = new Date(now);
    utimesSync(file, time, time);
  } catch {
    // Arquivo apagado por outra tela no meio: o próximo salvamento o recria.
  }
}

export function removeCacheFile(dir: string, name: string): void {
  rmSync(join(dir, name), { force: true });
}

/** Apaga os arquivos do tipo além dos `keep` usados mais recentemente. */
export function pruneCacheFiles(dir: string, kind: CacheFileKind, keep: number): string[] {
  let names: string[];
  try {
    names = readdirSync(dir).filter(
      (name) => name.startsWith(`${kind}-`) && name.endsWith(EXTENSION),
    );
  } catch {
    return [];
  }
  const dated = names.flatMap((name) => {
    try {
      return [{ name, at: statSync(join(dir, name)).mtimeMs }];
    } catch {
      return [];
    }
  });
  dated.sort((a, b) => b.at - a.at || a.name.localeCompare(b.name));
  const removed = dated.slice(keep).map((entry) => entry.name);
  for (const name of removed) removeCacheFile(dir, name);
  return removed;
}

type CacheFileEntry = Readonly<{ name: string; at: number; bytes: number }>;

function listCacheFiles(dir: string): CacheFileEntry[] {
  let names: string[];
  try {
    names = readdirSync(dir).filter(
      (name) =>
        (name.startsWith("conv-") || name.startsWith("prefix-")) && name.endsWith(EXTENSION),
    );
  } catch {
    return [];
  }
  return names.flatMap((name) => {
    try {
      const stat = statSync(join(dir, name));
      return [{ name, at: stat.mtimeMs, bytes: stat.size }];
    } catch {
      return [];
    }
  });
}

/**
 * Teto em bytes da pasta inteira (conversas e prefixos juntos): apaga os usados há mais tempo
 * até caber. `keep` (o arquivo recém-salvo) nunca sai, mesmo sozinho acima do teto.
 */
export function pruneCacheBytes(dir: string, maxBytes: number, keep: string): string[] {
  const entries = listCacheFiles(dir).sort((a, b) => b.at - a.at || a.name.localeCompare(b.name));
  let total = entries.find((entry) => entry.name === keep)?.bytes ?? 0;
  const removed: string[] = [];
  for (const entry of entries) {
    if (entry.name === keep) continue;
    if (total + entry.bytes <= maxBytes) {
      total += entry.bytes;
      continue;
    }
    removeCacheFile(dir, entry.name);
    removed.push(entry.name);
  }
  return removed;
}

const SlotStateSchema = z.object({
  /** Servidor a que o estado se refere (`pid:startedAt`); outro servidor = slot vazio. */
  server: z.string(),
  /** Arquivo de quem está no slot agora (conversa ou prefixo); null = ninguém conhecido. */
  holder: z.string().nullable(),
  /** O slot mudou desde o último salvamento do dono. */
  dirty: z.boolean(),
});
export type SlotState = z.infer<typeof SlotStateSchema>;

export function readSlotState(file: string): SlotState | null {
  try {
    const parsed = SlotStateSchema.safeParse(JSON.parse(readFileSync(file, "utf8")));
    return parsed.success ? parsed.data : null;
  } catch {
    return null; // ausente ou pela metade: o slot é tratado como desconhecido
  }
}

export function writeSlotState(file: string, state: SlotState): void {
  const temp = `${file}.${process.pid}.${crypto.randomUUID().slice(0, 8)}.tmp`;
  writeFileSync(temp, JSON.stringify(state), { mode: FILE_MODE });
  renameSync(temp, file);
}
