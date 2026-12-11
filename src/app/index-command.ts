import type { SimePaths } from "../config/paths.ts";
import type { SimeConfig } from "../config/schema.ts";
import { startContextRuntime } from "./context-runtime.ts";
import { exitOnSignals, once } from "./exit-signals.ts";
import { openRunInstance } from "./run-instance.ts";

const PROGRESS_STEP = 100;

/** `sime index [pasta]`: indexa sem abrir o chat; útil para a primeira carga e diagnóstico. */
export async function runIndexCommand(
  paths: SimePaths,
  config: SimeConfig,
  workspace: string,
): Promise<void> {
  const write = (line: string) => process.stdout.write(`${line}\n`);
  const instance = openRunInstance(paths);
  const runtime = await startContextRuntime({
    paths,
    config,
    workspace,
    instance,
    watch: "off",
    onProgress: (progress) => {
      if (progress.processed % PROGRESS_STEP === 0 || progress.phase === "done")
        write(`  ${progress.phase}: ${progress.processed}/${progress.total}`);
    },
    onWarning: (message) => write(`aviso: ${message}`),
  });
  // Ctrl+C no meio da indexação: sem isso o servidor de embedding (destacado) ficaria vivo.
  const stopAll = once(async () => {
    instance.close();
    await runtime.stop();
  });
  exitOnSignals(stopAll);
  try {
    for (const message of runtime.warnings) write(`aviso: ${message}`);
    const report = await runtime.engine.reindex();
    const stats = runtime.engine.stats();
    write(
      `Índice de ${runtime.engine.workspaceRoot}: ${report.scanned} arquivos verificados, ${report.updated} atualizados, ${report.removed} removidos em ${(report.durationMs / 1000).toFixed(1)}s.`,
    );
    write(
      `Trechos ${stats.chunks}, símbolos ${stats.symbols}, arestas ${stats.edges}, vetores ${stats.vectors}.`,
    );
    for (const failure of report.failed) write(`falha: ${failure.path}: ${failure.reason}`);
  } finally {
    await stopAll();
  }
}
