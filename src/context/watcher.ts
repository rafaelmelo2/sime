import { type FSWatcher, watch } from "node:fs";

export const POLL_INTERVAL_MS = 30_000;
export const DEBOUNCE_MS = 750;
const WINDOWS_MOUNT_PREFIX = "/mnt/";
const IGNORED_SEGMENTS: ReadonlySet<string> = new Set([".git", "node_modules"]);

export type WatchWorkspaceInput = Readonly<{
  root: string;
  /** Caminhos relativos alterados; vazio significa "reindexe tudo" (modo polling). */
  onChange: (paths: string[]) => void;
  pollIntervalMs?: number;
  debounceMs?: number;
  /** Força o polling, usado nos testes e em sistemas de arquivos sem eventos. */
  forcePolling?: boolean;
}>;

export type WorkspaceWatcher = Readonly<{ stop: () => void }>;

/** No WSL, pastas em /mnt/ (drvfs) não geram eventos de inotify; foi medido na Fase 1. */
export function isEventlessFilesystem(root: string): boolean {
  return root.startsWith(WINDOWS_MOUNT_PREFIX);
}

function isIgnored(relativePath: string): boolean {
  return relativePath.split(/[\\/]/).some((segment) => IGNORED_SEGMENTS.has(segment));
}

function startPolling(input: WatchWorkspaceInput): WorkspaceWatcher {
  const timer = setInterval(() => input.onChange([]), input.pollIntervalMs ?? POLL_INTERVAL_MS);
  return { stop: () => clearInterval(timer) };
}

function startEvents(input: WatchWorkspaceInput): WorkspaceWatcher {
  const pending = new Set<string>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const flush = (): void => {
    timer = undefined;
    const paths = [...pending];
    pending.clear();
    if (paths.length > 0) input.onChange(paths);
  };
  const watcher: FSWatcher = watch(input.root, { recursive: true }, (_event, filename) => {
    if (filename === null || isIgnored(filename)) return;
    pending.add(filename.replaceAll("\\", "/"));
    clearTimeout(timer);
    timer = setTimeout(flush, input.debounceMs ?? DEBOUNCE_MS);
  });
  return {
    stop() {
      clearTimeout(timer);
      watcher.close();
    },
  };
}

export function watchWorkspace(input: WatchWorkspaceInput): WorkspaceWatcher {
  const shouldPoll = input.forcePolling === true || isEventlessFilesystem(input.root);
  return shouldPoll ? startPolling(input) : startEvents(input);
}
