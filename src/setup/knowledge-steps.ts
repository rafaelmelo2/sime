import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import type { SimePaths } from "../config/paths.ts";
import type { EmbeddingConfig, EmbeddingDevice } from "../config/schema.ts";
import { EMBEDDING_MODEL, modelUrl } from "./catalog.ts";
import type { DownloadRequest } from "./download.ts";
import { createProgressReporter } from "./progress-reporter.ts";

type StepDeps = Readonly<{
  paths: SimePaths;
  report: (line: string) => void;
}>;

/** Baixa e verifica o modelo de embedding, retomável como o de chat. */
export async function downloadEmbeddingModel(
  deps: StepDeps &
    Readonly<{
      downloadVerified: (request: DownloadRequest) => Promise<void>;
      device: EmbeddingDevice;
    }>,
): Promise<EmbeddingConfig> {
  await deps.downloadVerified({
    url: modelUrl(EMBEDDING_MODEL),
    destination: join(deps.paths.models, EMBEDDING_MODEL.file),
    sha256: EMBEDDING_MODEL.sha256,
    expectedBytes: EMBEDDING_MODEL.bytes,
    onProgress: createProgressReporter(deps.report, EMBEDDING_MODEL.file),
  });
  deps.report(
    `Modelo de embedding verificado (${deps.device === "cpu" ? "só CPU" : "CPU com apoio da GPU"}).`,
  );
  return { id: EMBEDDING_MODEL.id, file: EMBEDDING_MODEL.file, device: deps.device };
}

/** Banco de conhecimento (SPEC §3.1 item 9): extensão vetorial e pastas dos índices e da memória. */
export async function prepareKnowledgeBase(
  deps: StepDeps & Readonly<{ ensureVectorExtension: (runtimeDir: string) => Promise<string> }>,
): Promise<void> {
  const extension = await deps.ensureVectorExtension(deps.paths.runtime);
  await mkdir(deps.paths.knowledge, { recursive: true });
  await mkdir(deps.paths.memory, { recursive: true });
  deps.report(`Banco de conhecimento pronto (extensão vetorial em ${extension}).`);
}
