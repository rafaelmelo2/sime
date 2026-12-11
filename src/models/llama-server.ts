import { closeSync, mkdirSync, openSync, readFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import { basename, dirname } from "node:path";

export const HEALTH_TIMEOUT_MS = 120_000;
export const HEALTH_POLL_INTERVAL_MS = 250;
export const STOP_GRACE_MS = 5000;
const LOG_TAIL_LINES = 20;
const ALL_GPU_LAYERS = 99;
const LOOPBACK = "127.0.0.1";

export type LlamaServerOptions = Readonly<{
  binaryPath: string;
  modelPath: string;
  contextTokens: number;
  gpuLayers: number;
  logFile: string;
  /** "embedding" sobe o servidor só para vetores: sem template de chat e sem cache quantizado. */
  role: "chat" | "embedding";
  /** false mantém o KV cache na RAM (`--no-kv-offload`): janela longa sem gastar VRAM, mais lenta. */
  kvOffload?: boolean;
  /** Threads de CPU (`-t`); ausente deixa o padrão do llama-server. */
  threads?: number;
  /** "" esconde todas as GPUs do processo (CUDA_VISIBLE_DEVICES). */
  cudaVisibleDevices?: string;
  /** Pedidos ao mesmo tempo (`-np`); cada um recebe a janela inteira (`-c` vezes N). Padrão 1. */
  parallelSlots?: number;
  /** Sessão própria (setsid): sobrevive à instância que o criou e ao terminal fechado (ADR 0008). */
  detached?: boolean;
  /** Máximo de checkpoints do contexto por slot (`--ctx-checkpoints`); ausente = padrão do servidor (32). */
  ctxCheckpoints?: number;
  /** Pasta onde o servidor salva e restaura o estado do slot (`--slot-save-path`, ADR 0009). */
  slotSavePath?: string;
  /** Chamado assim que o processo existe, antes de ficar pronto. */
  onSpawn?: (pid: number) => void;
  /** Abortado durante a espera pelo /health: encerra o processo e rejeita (o sime está saindo). */
  signal?: AbortSignal;
}>;

export type LlamaServer = Readonly<{
  baseUrl: string;
  modelId: string;
  pid: number;
  stop: () => Promise<void>;
}>;

/** Metade dos núcleos lógicos (os físicos, na prática): o PC continua usável durante a inferência. */
export function defaultCpuThreads(): number {
  return Math.max(1, Math.floor(availableParallelism() / 2));
}

const MIN_CPU_EMBEDDING_THREADS = 2;
const CPU_EMBEDDING_SHARE = 4;

/**
 * Embedding na CPU: no máximo 1/4 dos núcleos lógicos, mínimo 2 (decisão do dono). Medido com
 * a metade (6 de 12): ~460 a 630% de CPU durante a indexação, pesando a máquina inteira.
 */
export function cpuEmbeddingThreads(logicalCores = availableParallelism()): number {
  return Math.max(MIN_CPU_EMBEDDING_THREADS, Math.floor(logicalCores / CPU_EMBEDDING_SHARE));
}

async function findFreePort(): Promise<number> {
  const listener = Bun.listen({ hostname: LOOPBACK, port: 0, socket: { data() {} } });
  const port = listener.port;
  listener.stop(true);
  return port;
}

/**
 * Lote de 512: o Qwen3-Embedding (atenção causal, pooling no último token) divide o trecho em
 * vários ubatches sem mudar o vetor (cosseno 0,9998 medido) e a VRAM cai de 1746 para 1172 MiB
 * sem perder velocidade (ADR 0008).
 */
const EMBEDDING_ROLE_ARGS = ["--embedding", "-ub", "512", "-b", "512"] as const;
/** Tipo do KV do chat: entra na identidade do cache salvo do slot (ADR 0009). */
export const CHAT_KV_CACHE_TYPE = "q8_0";
/**
 * Checkpoints do estado do Qwen3.5 por slot (~50 MiB cada no arquivo salvo). O prompt só cresce
 * no fim (ADR 0009), então poucos bastam: medido com 2, 4 e 8, o turno seguinte e a conversa
 * restaurada reaproveitam igual; o padrão do servidor (32) levava uma conversa a ~2 GB.
 */
export const CHAT_CTX_CHECKPOINTS = 2;
const CHAT_ROLE_ARGS = [
  "--cache-type-k",
  CHAT_KV_CACHE_TYPE,
  "--cache-type-v",
  CHAT_KV_CACHE_TYPE,
  "--jinja",
] as const;

export function buildServerArgs(options: LlamaServerOptions, port: number): string[] {
  const layers = options.gpuLayers === -1 ? ALL_GPU_LAYERS : options.gpuLayers;
  const roleArgs = options.role === "embedding" ? EMBEDDING_ROLE_ARGS : CHAT_ROLE_ARGS;
  const slots = options.parallelSlots ?? 1;
  return [
    "-m",
    options.modelPath,
    // O llama-server divide `-c` entre os slots (sem KV unificado): N janelas inteiras.
    "-c",
    String(options.contextTokens * slots),
    // Um slot por padrão: o automático multiplica o KV sem ganho para um usuário.
    "-np",
    String(slots),
    "--no-kv-unified",
    "-ngl",
    String(layers),
    "-fa",
    "on",
    ...roleArgs,
    ...(options.kvOffload === false ? ["--no-kv-offload"] : []),
    ...(options.threads === undefined ? [] : ["-t", String(options.threads)]),
    ...(options.slotSavePath === undefined ? [] : ["--slot-save-path", options.slotSavePath]),
    ...(options.ctxCheckpoints === undefined
      ? []
      : ["--ctx-checkpoints", String(options.ctxCheckpoints)]),
    "--no-webui",
    "--host",
    LOOPBACK,
    "--port",
    String(port),
  ];
}

function readLogTail(logFile: string): string {
  try {
    return readFileSync(logFile, "utf8").split("\n").slice(-LOG_TAIL_LINES).join("\n");
  } catch {
    return "(log indisponível)";
  }
}

async function isHealthy(baseUrl: string): Promise<boolean> {
  try {
    return (await fetch(`${baseUrl}/health`)).status === 200;
  } catch {
    return false; // servidor ainda subindo: conexão recusada é esperada
  }
}

async function waitUntilHealthy(
  baseUrl: string,
  process: Bun.Subprocess,
  logFile: string,
  signal: AbortSignal | undefined,
): Promise<void> {
  const deadline = Date.now() + HEALTH_TIMEOUT_MS;
  while (Date.now() < deadline) {
    if (signal?.aborted) throw new Error("Carga do llama-server cancelada: o sime está fechando");
    if (process.exitCode !== null) {
      throw new Error(
        `llama-server encerrou com código ${process.exitCode} antes de ficar pronto. Fim do log:\n${readLogTail(logFile)}`,
      );
    }
    if (await isHealthy(baseUrl)) return;
    await Bun.sleep(HEALTH_POLL_INTERVAL_MS);
  }
  throw new Error(
    `llama-server não respondeu /health em ${HEALTH_TIMEOUT_MS / 1000}s. Fim do log:\n${readLogTail(logFile)}`,
  );
}

function spawnServer(options: LlamaServerOptions, port: number): Bun.Subprocess {
  mkdirSync(dirname(options.logFile), { recursive: true });
  const logFd = openSync(options.logFile, "a");
  try {
    const libraryPath = [dirname(options.binaryPath), process.env.LD_LIBRARY_PATH]
      .filter(Boolean)
      .join(":");
    return Bun.spawn([options.binaryPath, ...buildServerArgs(options, port)], {
      detached: options.detached ?? false,
      stdin: "ignore",
      stdout: logFd,
      stderr: logFd,
      env: {
        ...process.env,
        LD_LIBRARY_PATH: libraryPath,
        ...(options.cudaVisibleDevices === undefined
          ? {}
          : { CUDA_VISIBLE_DEVICES: options.cudaVisibleDevices }),
      },
    });
  } finally {
    closeSync(logFd);
  }
}

async function stopProcess(subprocess: Bun.Subprocess): Promise<void> {
  if (subprocess.exitCode !== null) return;
  subprocess.kill("SIGTERM");
  const timer = setTimeout(() => subprocess.kill("SIGKILL"), STOP_GRACE_MS);
  await subprocess.exited;
  clearTimeout(timer);
}

/** Id exibido do modelo: nome do arquivo sem a extensão. */
export function modelIdFromPath(modelPath: string): string {
  return basename(modelPath).replace(/\.gguf$/i, "");
}

export async function startLlamaServer(options: LlamaServerOptions): Promise<LlamaServer> {
  const port = await findFreePort();
  const baseUrl = `http://${LOOPBACK}:${port}`;
  const subprocess = spawnServer(options, port);
  if (options.detached) subprocess.unref();
  options.onSpawn?.(subprocess.pid);
  try {
    await waitUntilHealthy(baseUrl, subprocess, options.logFile, options.signal);
  } catch (error) {
    await stopProcess(subprocess);
    throw error;
  }
  const modelId = modelIdFromPath(options.modelPath);
  return { baseUrl, modelId, pid: subprocess.pid, stop: () => stopProcess(subprocess) };
}
