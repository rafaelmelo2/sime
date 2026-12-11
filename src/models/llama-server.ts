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
const CHAT_ROLE_ARGS = ["--cache-type-k", "q8_0", "--cache-type-v", "q8_0", "--jinja"] as const;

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
