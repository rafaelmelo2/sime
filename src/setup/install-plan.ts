import { homedir } from "node:os";
import { join } from "node:path";
import type { SimePaths } from "../config/paths.ts";
import type { RuntimeVariant } from "../config/schema.ts";
import { BROWSER_BUILD, browserInstallDir } from "../web/browser-build.ts";
import { EMBEDDING_MODEL, RUNTIME_BUILD } from "./catalog.ts";

/** Medido no executável compilado (`bun run build`), ADR 0007 e 0008. */
const EXECUTABLE_BYTES = 136_000_000;
/** Medido: llama.cpp b13146 CUDA 12.8 extraído, com as bibliotecas do cudart (ADR 0008). */
const CUDA_RUNTIME_BYTES = 1_900_000_000;
/** Medido: Chromium extraído (ADR 0007). */
const BROWSER_EXTRACTED_BYTES = 291_000_000;
const BYTES_PER_GB = 1_000_000_000;
const BYTES_PER_MB = 1_000_000;

export type InstallPlanInput = Readonly<{
  paths: SimePaths;
  env: Record<string, string | undefined>;
  variant: RuntimeVariant;
  chatModel: Readonly<{ file: string; bytes: number }>;
  strongModel?: Readonly<{ file: string; bytes: number }>;
  noBrowser: boolean;
}>;

function size(bytes: number): string {
  if (bytes >= BYTES_PER_GB) return `~${(bytes / BYTES_PER_GB).toFixed(1).replace(".", ",")} GB`;
  return `~${Math.round(bytes / BYTES_PER_MB)} MB`;
}

/** Mesmo destino do `scripts/install.sh`: `SIME_BIN_DIR` ou `~/.local/bin`. */
function executablePath(env: Record<string, string | undefined>): string {
  return join(env.SIME_BIN_DIR ?? join(homedir(), ".local", "bin"), "sime");
}

function runtimeSize(variant: RuntimeVariant): string {
  return variant.startsWith("cuda")
    ? size(CUDA_RUNTIME_BYTES)
    : "tamanho não medido nesta variante";
}

/** Medido no 4B a 32k (ADR 0009): ~250 MB por prefixo, 0,3 a 0,75 GB por conversa; teto ~2,2 GB. */
const PROMPT_CACHE_SIZE = "no máximo 3 GB, ajustável em localModel.promptCacheMaxGiB";

/**
 * O que o setup vai gravar e onde, antes de baixar qualquer coisa (decisão do dono, ADR 0008).
 * Os caminhos vêm de `SimePaths`, então respeitam `SIME_HOME`.
 */
export function describeInstallPlan(input: InstallPlanInput): string[] {
  const { paths, variant, chatModel, strongModel } = input;
  const lines = [
    "O sime vai usar estas pastas:",
    `  Executável: ${executablePath(input.env)} (${size(EXECUTABLE_BYTES)}, copiado pelo scripts/install.sh)`,
    `  Runtime do llama.cpp ${RUNTIME_BUILD} (${variant}): ${join(paths.runtime, "llama.cpp")} (${runtimeSize(variant)})`,
    `  Modelo de chat: ${join(paths.models, chatModel.file)} (${size(chatModel.bytes)})`,
  ];
  if (strongModel)
    lines.push(
      `  Modelo forte: ${join(paths.models, strongModel.file)} (${size(strongModel.bytes)})`,
    );
  lines.push(
    `  Modelo de embeddings: ${join(paths.models, EMBEDDING_MODEL.file)} (${size(EMBEDDING_MODEL.bytes)})`,
  );
  lines.push(
    input.noBrowser
      ? "  Navegador (Chromium): pulado por --no-browser"
      : `  Navegador (Chromium): ${browserInstallDir(paths.runtime)} (${size(BROWSER_EXTRACTED_BYTES)}; download de ${size(BROWSER_BUILD.bytes)})`,
    `  Pacotes baixados (runtime e navegador): ${paths.downloads} (até o tamanho dos pacotes)`,
    `  Conversas salvas do modelo local: ${paths.promptCache} (até 5 conversas e 3 prefixos; ${PROMPT_CACHE_SIZE})`,
    `  Config e credencial (permissão 0600): ${paths.config} (poucos KB)`,
    `  Sessões: ${paths.sessions}; índices dos projetos: ${paths.knowledge}; memória: ${paths.memory}`,
    "    (crescem com o uso)",
    `  Logs: ${paths.logs}; estado das telas abertas: ${paths.run}`,
  );
  return lines;
}
