import { join } from "node:path";
import type { SimePaths } from "../config/paths.ts";
import type { LocalModelConfig } from "../config/schema.ts";
import { findCatalogModel, modelUrl, selectStrongModel } from "./catalog.ts";
import type { DownloadRequest } from "./download.ts";
import type { HardwareInfo } from "./hardware.ts";
import { createProgressReporter } from "./progress-reporter.ts";

export type StrongModelRequest = Readonly<{
  paths: SimePaths;
  hardware: HardwareInfo;
  primary: LocalModelConfig;
  /** `--strong-model <id>`: força o modelo, mesmo sem VRAM suficiente. */
  forcedId?: string;
  report: (line: string) => void;
  downloadVerified: (request: DownloadRequest) => Promise<void>;
}>;

/** Escolhe e baixa o modelo forte; sem VRAM e sem a flag, não baixa nada. */
export async function prepareStrongModel(
  request: StrongModelRequest,
): Promise<LocalModelConfig | undefined> {
  const strong = selectStrongModel(request.hardware, request.primary, request.forcedId);
  if (!strong) {
    request.report(
      "Modelo forte local não oferecido (VRAM abaixo de 8000 MiB ou principal maior).",
    );
    return undefined;
  }
  const model = findCatalogModel(strong.id);
  await request.downloadVerified({
    url: modelUrl(model),
    destination: join(request.paths.models, model.file),
    sha256: model.sha256,
    expectedBytes: model.bytes,
    onProgress: createProgressReporter(request.report, model.file),
  });
  request.report(`Modelo forte verificado: ${strong.id}.`);
  return strong;
}
