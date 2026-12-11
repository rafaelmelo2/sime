import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { TaskRun } from "./metrics.ts";
import type { BenchSummary, RunGroupSummary } from "./summary.ts";

const MS_PER_SECOND = 1000;

/** Tudo o que uma rodada do benchmark grava em `bench/results`. */
export type BenchReport = Readonly<{
  strategy: string;
  startedAt: string;
  finishedAt: string;
  /** Por que a rodada parou antes do fim (ex.: chamada remota); nulo se terminou. */
  aborted: string | null;
  environment: Readonly<Record<string, string | number | boolean | null>>;
  /** Tentativas de sair da máquina, bloqueadas; qualquer uma reprova a rodada. */
  remoteAttempts: readonly string[];
  summary: BenchSummary;
  runs: readonly TaskRun[];
}>;

/** `2026-12-11T14-03-22` (sem `:` para servir de nome de arquivo). */
export function fileStamp(date: Date): string {
  return date.toISOString().slice(0, 19).replaceAll(":", "-");
}

export async function writeReport(dir: string, report: BenchReport): Promise<string> {
  await mkdir(dir, { recursive: true });
  const file = join(dir, `${fileStamp(new Date(report.startedAt))}-${report.strategy}.json`);
  await writeFile(file, `${JSON.stringify(report, null, 2)}\n`);
  return file;
}

function seconds(ms: number | null): string {
  return ms === null ? "-" : (ms / MS_PER_SECOND).toFixed(1);
}

function whole(value: number): string {
  return Math.round(value).toString();
}

function decimal(value: number): string {
  return value.toFixed(1);
}

const HEADERS = [
  "tarefa",
  "ok",
  "parede s (mediana)",
  "1ª resposta s",
  "passos",
  "ferramentas",
  "erros ferr.",
  "delegações",
  "falhas valid.",
  "prompt_n",
  "cache_n",
  "predicted_n",
] as const;

function row(label: string, group: RunGroupSummary): string[] {
  return [
    label,
    `${group.successes}/${group.attempts}`,
    seconds(group.medianWallMs),
    seconds(group.meanFirstTextMs),
    decimal(group.meanSteps),
    decimal(group.meanToolCalls),
    whole(group.toolErrors),
    whole(group.delegations),
    whole(group.validationFailures),
    whole(group.meanPromptN),
    whole(group.meanCacheN),
    whole(group.meanPredictedN),
  ];
}

function align(rows: readonly string[][]): string {
  const widths = HEADERS.map((_, column) =>
    Math.max(...rows.map((cells) => (cells[column] ?? "").length)),
  );
  return rows
    .map((cells) =>
      cells
        .map((cell, column) =>
          column === 0 ? cell.padEnd(widths[column] ?? 0) : cell.padStart(widths[column] ?? 0),
        )
        .join("  "),
    )
    .join("\n");
}

/** Tabela do terminal: médias por tentativa, exceto erros, delegações e falhas (somas). */
export function formatSummaryTable(summary: BenchSummary): string {
  const rows = [
    [...HEADERS],
    ...summary.tasks.map((task) => row(task.taskId, task)),
    row("TOTAL", summary.total),
  ];
  const total = summary.total;
  const footer = [
    `Sucesso: ${(total.successRate * 100).toFixed(0)}% (${total.successes}/${total.attempts}).`,
    `Tempo somado: ${seconds(total.totalWallMs)} s.`,
    `Tokens do servidor local: prompt_n ${total.totalPromptN}, cache_n ${total.totalCacheN}, predicted_n ${total.totalPredictedN}.`,
    `Passos remotos: ${total.remoteSteps}; escalonamentos: ${total.escalations}.`,
  ];
  return `${align(rows)}\n\n${footer.join("\n")}`;
}
