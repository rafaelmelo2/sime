const PROGRESS_STEP_PERCENT = 10;

export type DownloadProgress = Readonly<{ downloadedBytes: number; totalBytes?: number }>;

/** Relata o download de 10 em 10% para não inundar o terminal. */
export function createProgressReporter(report: (line: string) => void, label: string) {
  let lastReported = -1;
  return ({ downloadedBytes, totalBytes }: DownloadProgress) => {
    if (!totalBytes) return;
    const percent = Math.floor(((downloadedBytes / totalBytes) * 100) / PROGRESS_STEP_PERCENT);
    if (percent === lastReported) return;
    lastReported = percent;
    report(`Baixando ${label}: ${percent * PROGRESS_STEP_PERCENT}%`);
  };
}
