import { existsSync } from "node:fs";
import { mkdir, rename, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { SimePaths } from "../config/paths.ts";
import { BrowserUnavailableError, probeBrowser } from "../web/browse-page.ts";
import {
  BROWSER_BUILD,
  browserExecutablePath,
  browserInstallDir,
  currentBrowserAptCommand,
  isBrowserPlatformSupported,
} from "../web/browser-build.ts";
import { type DownloadRequest, downloadVerified } from "./download.ts";
import { createProgressReporter } from "./progress-reporter.ts";

/**
 * Etapa opcional do setup: Chromium sem janela para o `web_browse` (ADR 0007).
 * Nunca derruba o setup: sem rede, sem `unzip` ou sem as bibliotecas do sistema,
 * explica o que fazer e o resto do sime segue funcionando.
 */

export type BrowserStatus = "ready" | "missing-libraries" | "failed" | "unsupported";

export type BrowserStepDeps = Readonly<{
  downloadVerified: (request: DownloadRequest) => Promise<void>;
  probe: (executablePath: string) => Promise<void>;
  aptCommand: () => Promise<string>;
}>;

const DEFAULT_DEPS: BrowserStepDeps = {
  downloadVerified,
  probe: probeBrowser,
  aptCommand: currentBrowserAptCommand,
};
const MIB = 1024 * 1024;
const WITHOUT_BROWSER =
  "O resto do sime funciona sem o navegador; só o web_browse fica indisponível.";

async function unzip(archive: string, destination: string): Promise<void> {
  let proc: Bun.Subprocess<"ignore", "ignore", "pipe">;
  try {
    proc = Bun.spawn(["unzip", "-q", "-o", archive, "-d", destination], {
      stdin: "ignore",
      stdout: "ignore",
      stderr: "pipe",
    });
  } catch {
    throw new Error("comando unzip não encontrado; instale com: sudo apt install -y unzip");
  }
  const stderr = await new Response(proc.stderr).text();
  if ((await proc.exited) !== 0) throw new Error(`Falha ao extrair ${archive}: ${stderr.trim()}`);
}

/** Baixa (SHA-256 conferido, retomável) e extrai em `runtime/chromium/<versão>`; idempotente. */
export async function installBrowser(
  paths: SimePaths,
  report: (line: string) => void,
  download: BrowserStepDeps["downloadVerified"] = downloadVerified,
): Promise<string> {
  const executable = browserExecutablePath(paths.runtime);
  if (existsSync(executable)) return executable;
  const archive = join(paths.downloads, BROWSER_BUILD.file);
  await download({
    url: BROWSER_BUILD.url,
    destination: archive,
    sha256: BROWSER_BUILD.sha256,
    expectedBytes: BROWSER_BUILD.bytes,
    onProgress: createProgressReporter(report, "o navegador"),
  });
  const installDir = browserInstallDir(paths.runtime);
  const partialDir = `${installDir}.partial`;
  await rm(partialDir, { recursive: true, force: true });
  await mkdir(dirname(installDir), { recursive: true });
  await unzip(archive, partialDir);
  await rm(installDir, { recursive: true, force: true });
  await rename(partialDir, installDir);
  if (!existsSync(executable))
    throw new Error(`Chromium não encontrado após extrair: ${executable}`);
  return executable;
}

/** O caso comum (WSL ou Ubuntu limpo) é faltar biblioteca: mostra o apt exato para esta versão do sistema. */
async function reportLaunchFailure(
  error: unknown,
  deps: BrowserStepDeps,
  report: (line: string) => void,
): Promise<BrowserStatus> {
  const message = error instanceof Error ? error.message : String(error);
  report(`Navegador baixado, mas não abriu: ${message}`);
  report("Instale as bibliotecas do sistema e rode o setup de novo:");
  report(`  ${await deps.aptCommand()}`);
  report("  sime setup");
  report(WITHOUT_BROWSER);
  return error instanceof BrowserUnavailableError && message.includes("biblioteca")
    ? "missing-libraries"
    : "failed";
}

export async function ensureBrowser(
  paths: SimePaths,
  report: (line: string) => void,
  overrides: Partial<BrowserStepDeps> = {},
): Promise<BrowserStatus> {
  const deps = { ...DEFAULT_DEPS, ...overrides };
  if (!isBrowserPlatformSupported()) {
    report(
      `Navegador sem build para ${process.platform}-${process.arch}; pulando. ${WITHOUT_BROWSER}`,
    );
    return "unsupported";
  }
  const sizeMiB = Math.round(BROWSER_BUILD.bytes / MIB);
  report(
    `Instalando o navegador sem janela (Chromium ${BROWSER_BUILD.browserVersion}, ${sizeMiB} MB).`,
  );
  let executable: string;
  try {
    executable = await installBrowser(paths, report, deps.downloadVerified);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    report(
      `Navegador não instalado: ${reason}. Rode sime setup de novo para tentar. ${WITHOUT_BROWSER}`,
    );
    return "failed";
  }
  try {
    await deps.probe(executable);
  } catch (error) {
    return reportLaunchFailure(error, deps, report);
  }
  report("Navegador testado: abriu uma página em branco.");
  return "ready";
}
