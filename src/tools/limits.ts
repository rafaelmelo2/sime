/** Limites por chamada: protegem o contexto do modelo local (16k tokens). */
export const MAX_READ_LINES = 2000;
export const MAX_READ_BYTES = 50_000;
export const MAX_READ_FILE_SIZE = 10_000_000;
export const MAX_LINE_CHARS = 2000;
export const MAX_LIST_ENTRIES = 500;
export const DEFAULT_LIST_DEPTH = 1;
export const MAX_LIST_DEPTH = 5;
export const MAX_SEARCH_RESULTS = 100;
export const MAX_SEARCH_LINE_CHARS = 300;
export const MAX_SEARCH_FILE_BYTES = 1_000_000;
export const DEFAULT_COMMAND_TIMEOUT_SECONDS = 60;
export const MAX_COMMAND_TIMEOUT_SECONDS = 600;
export const MAX_COMMAND_OUTPUT_BYTES = 30_000;
export const STREAM_DRAIN_GRACE_MS = 1000;
export const MAX_DIFF_LINES = 20;
export const IGNORED_DIRECTORIES: ReadonlySet<string> = new Set([".git", "node_modules"]);
