import { mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { exitOnSignals, once } from "../app/exit-signals.ts";
import { createConfiguredModelManager } from "../app/model-manager-runtime.ts";
import { openRunInstance } from "../app/run-instance.ts";
import type { SimePaths } from "../config/paths.ts";
import type { SimeConfig } from "../config/schema.ts";
import { loadConfig } from "../config/store.ts";
import type { ModelManager } from "../models/model-manager.ts";
import { systemProcessOps } from "../models/process-identity.ts";
import { createRunRegistry } from "../models/run-registry.ts";
import { installFetchGuard, type LlamaTimings } from "./fetch-guard.ts";
import { type BenchReport, fileStamp, formatSummaryTable, writeReport } from "./report.ts";
import { type BenchProbe, runBench } from "./runner.ts";
import { type BenchEnvironment, findStrategy } from "./strategies.ts";
import { summarizeRuns } from "./summary.ts";
import { loadTasks, type TaskSource } from "./task-loader.ts";

const MAX_REPEAT = 20;
/** Credencial falsa: a chave real da Anthropic nunca entra no processo do benchmark. */
const FAKE_API_KEY = "sime-bench-sem-nuvem";

export type BenchArgs = Readonly<{
  strategy: string;
  tasks: string | undefined;
  repeat: number;
  /** Pasta com `tasks/`, `fixtures/` e `results/` (padrão: `bench` do diretório atual). */
  dir: string;
}>;

function optionValue(args: readonly string[], flag: string, example: string): string | undefined {
  const index = args.indexOf(flag);
  if (index === -1) return undefined;
  const value = args[index + 1];
  if (!value || value.startsWith("--"))
    throw new Error(`Opção ${flag} sem valor; esperado, ex.: ${flag} ${example}`);
  return value;
}

export function parseBenchArgs(args: readonly string[]): BenchArgs {
  const known = new Set(["--strategy", "--tasks", "--repeat", "--dir"]);
  for (const [index, arg] of args.entries())
    if (arg.startsWith("--") && !known.has(arg))
      throw new Error(`Opção desconhecida do bench: "${arg}" (posição ${index + 1}).`);
  const rawRepeat = optionValue(args, "--repeat", "2") ?? "1";
  const repeat = Number(rawRepeat);
  if (!Number.isInteger(repeat) || repeat < 1 || repeat > MAX_REPEAT)
    throw new Error(`--repeat inválido: "${rawRepeat}"; esperado inteiro de 1 a ${MAX_REPEAT}.`);
  return {
    strategy: optionValue(args, "--strategy", "single") ?? "single",
    tasks: optionValue(args, "--tasks", "ts-,table"),
    repeat,
    dir: resolve(optionValue(args, "--dir", "bench") ?? "bench"),
  };
}

/**
 * Sessões, memória, índice, permissões, agentes do usuário e cache do prompt vão para uma
 * pasta descartável: o benchmark não aparece no /resume, não lê memórias pessoais e não
 * empurra conversas reais para fora do cache. Modelos, runtime, logs e `run` são os reais.
 */
export function isolatedPaths(real: SimePaths, home: string): SimePaths {
  const sessions = join(home, "sessions");
  const memory = join(home, "memory");
  return {
    ...real,
    permissionsFile: join(home, "permissions.json"),
    mcpFile: join(home, "mcp.json"),
    agents: join(home, "agents"),
    sessions,
    sessionsDb: join(sessions, "sessions.db"),
    promptCache: join(home, "prompt-cache"),
    knowledge: join(home, "knowledge"),
    memory,
    memoryDb: join(memory, "memory.db"),
  };
}

/** Nuvem negada e modelo sem repouso: o tempo de recarga não contamina as tarefas. */
export function benchConfig(config: SimeConfig): SimeConfig {
  return {
    ...config,
    remote: { ...config.remote, consent: "deny" },
    localModel: { ...config.localModel, idleUnloadSeconds: 0 },
  };
}

/** Outro sime aberto disputa a GPU e a fila: a medida não valeria. */
function assertAlone(real: SimePaths): void {
  const registry = createRunRegistry({ dir: real.run, processes: systemProcessOps() });
  const others = registry.liveLeases().filter((lease) => lease.pid !== process.pid);
  if (others.length > 0) {
    const pids = others.map((lease) => lease.pid).join(", ");
    throw new Error(
      `Outro sime está aberto (pid ${pids}); feche-o antes do benchmark, que precisa da GPU só para ele.`,
    );
  }
}

/** `.work` vazio some; com cópias de outra rodada em andamento, fica. */
function removeIfEmpty(dir: string): void {
  try {
    if (readdirSync(dir).length === 0) rmSync(dir, { recursive: true });
  } catch {
    // Já não existe.
  }
}

function createProbe() {
  let timings: LlamaTimings[] = [];
  let remote: string[] = [];
  const probe: BenchProbe = {
    takeTimings: () => {
      const taken = timings;
      timings = [];
      return taken;
    },
    takeRemoteAttempts: () => {
      const taken = remote;
      remote = [];
      return taken;
    },
  };
  const allRemote: string[] = [];
  const restore = installFetchGuard({
    onTimings: (item) => timings.push(item),
    onRemoteAttempt: (target) => {
      remote.push(target);
      allRemote.push(target);
    },
  });
  return { probe, restore, allRemote };
}

function log(line: string): void {
  process.stdout.write(`${line}\n`);
}

/** `sime bench`: roda as tarefas, grava o JSON em `<dir>/results` e mostra a tabela. */
export async function runBenchCommand(real: SimePaths, rawArgs: readonly string[]): Promise<void> {
  const args = parseBenchArgs(rawArgs);
  const strategy = findStrategy(args.strategy);
  const source: TaskSource = {
    tasksDir: join(args.dir, "tasks"),
    fixturesDir: join(args.dir, "fixtures"),
  };
  const tasks = loadTasks(source, args.tasks);
  const realConfig = await loadConfig(real);
  if (!realConfig) throw new Error("sime ainda não configurado; rode: sime setup");
  assertAlone(real);
  const config = benchConfig(realConfig);
  const home = realpathSync(mkdtempSync(join(tmpdir(), "sime-bench-")));
  // As cópias ficam em `<dir>/.work`, não em /tmp: o `bun` do snap não enxerga /tmp, e o
  // modelo roda os comandos com o mesmo PATH que o sime teria num projeto em casa.
  const workDir = join(args.dir, ".work", fileStamp(new Date()));
  const paths = isolatedPaths(real, home);
  const { probe, restore, allRemote } = createProbe();
  const instance = openRunInstance(real);
  let manager: ModelManager | null = null;
  const cleanup = once(async () => {
    instance.close();
    await manager?.release();
    restore();
    rmSync(home, { recursive: true, force: true });
    rmSync(workDir, { recursive: true, force: true });
    removeIfEmpty(dirname(workDir));
  });
  exitOnSignals(cleanup);
  const startedAt = new Date().toISOString();
  try {
    mkdirSync(workDir, { recursive: true });
    manager = await createConfiguredModelManager(paths, config, instance);
    log(
      `Benchmark ${strategy.name}: ${tasks.length} tarefas x ${args.repeat}. Carregando o modelo...`,
    );
    const loadStart = performance.now();
    await manager.acquire("primary", "benchmark");
    const modelLoadMs = Math.round(performance.now() - loadStart);
    log(`Modelo pronto em ${(modelLoadMs / 1000).toFixed(1)}s.`);
    const env: BenchEnvironment = {
      paths,
      config,
      credentials: { anthropicApiKey: FAKE_API_KEY },
      manager,
      instance,
    };
    const outcome = await runBench({
      env,
      strategy,
      tasks,
      repeat: args.repeat,
      source,
      workDir,
      checkEnv: { ...process.env },
      probe,
      log,
    });
    const report: BenchReport = {
      strategy: strategy.name,
      startedAt,
      finishedAt: new Date().toISOString(),
      aborted: outcome.aborted,
      environment: {
        model: config.localModel.id,
        contextTokens: config.localModel.contextTokens,
        runtime: `${config.runtime.build}-${config.runtime.variant}`,
        repeat: args.repeat,
        taskFilter: args.tasks ?? null,
        modelLoadMs,
        bun: Bun.which("bun"),
      },
      remoteAttempts: allRemote,
      summary: summarizeRuns(outcome.runs),
      runs: outcome.runs,
    };
    const file = await writeReport(join(args.dir, "results"), report);
    log(`\n${formatSummaryTable(report.summary)}\n\nResultado completo: ${file}`);
    if (outcome.aborted) {
      log(`Benchmark interrompido: ${outcome.aborted}`);
      process.exitCode = 1;
    }
  } finally {
    await cleanup();
  }
}
