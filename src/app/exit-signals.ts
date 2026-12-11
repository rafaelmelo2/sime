/** Sinais que encerram o sime: Ctrl+C fora do Ink, `kill` e terminal fechado (SIGHUP). */
const EXIT_SIGNALS = ["SIGINT", "SIGTERM", "SIGHUP"] as const;
/** Código de saída convencional de processo interrompido por sinal (128 + SIGINT). */
const EXIT_BY_SIGNAL = 130;

/** Roda `task` uma vez só, mesmo chamada pelo fim normal e por um sinal ao mesmo tempo. */
export function once(task: () => Promise<void>): () => Promise<void> {
  let running: Promise<void> | undefined;
  return () => {
    running ??= task();
    return running;
  };
}

/**
 * No primeiro sinal, limpa (`cleanup`, que deve apagar a lease antes de tudo) e sai.
 * No segundo, sai na hora: os servidores ficam para a próxima tela adotar (ADR 0008).
 * `on`, não `once`: o signal-exit do Ink só re-emite o sinal (matando o processo antes da
 * limpeza) quando ele é o único ouvinte.
 */
export function exitOnSignals(cleanup: () => Promise<void>): void {
  let seen = 0;
  for (const signal of EXIT_SIGNALS)
    process.on(signal, () => {
      seen++;
      if (seen > 1) process.exit(EXIT_BY_SIGNAL);
      void cleanup().finally(() => process.exit(EXIT_BY_SIGNAL));
    });
}

export type ShutdownSteps = Readonly<{
  /** Solta a lease desta tela (vem antes de tudo, ADR 0008). */
  closeInstance: () => void;
  /**
   * Entrega o desligamento dos servidores a um processo solto (logo depois da lease, antes de
   * qualquer espera: um segundo Ctrl+C ou o terminal fechado não deixam órfão).
   */
  handOffServers: () => "spawned" | "not-needed" | "failed";
  /** Para de repassar eventos do núcleo para o harness (sessão, tela). */
  silenceEvents: () => void;
  /** Para relógios e cancela carga, aquecimento e indexação desta tela, sem esperar. */
  detach: () => void;
  cleanups: ReadonlyArray<() => Promise<void> | void>;
  /** Desliga os servidores aqui mesmo; só quando a entrega falhou. Pode emitir `model.unloaded`. */
  releaseModels: () => Promise<void>;
}>;

/**
 * Encerramento em ordem. Os eventos são silenciados antes das limpezas: o `model.unloaded`
 * do `releaseModels` chegava depois de a sessão fechar e terminava em "Database has closed".
 */
export function createShutdown(steps: ShutdownSteps): () => Promise<void> {
  return once(async () => {
    steps.closeInstance();
    const handOff = steps.handOffServers();
    steps.silenceEvents();
    steps.detach();
    for (const cleanup of steps.cleanups) await cleanup();
    if (handOff === "failed") await steps.releaseModels();
  });
}
