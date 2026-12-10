import { join } from "node:path";

/**
 * Chromium sem janela (chrome-headless-shell) casado com playwright-core 1.66.0:
 * `browsers.json` do pacote aponta a revisão 1259, Chrome for Testing 160.0.8195.19.
 * O setup baixa o zip do CDN do Playwright com SHA-256 fixo, como o llama.cpp (ADR 0007).
 */
export const BROWSER_BUILD = {
  playwrightVersion: "1.66.0",
  browserVersion: "160.0.8195.19",
  url: "https://cdn.playwright.dev/builds/cft/160.0.8195.19/linux64/chrome-headless-shell-linux64.zip",
  file: "chrome-headless-shell-linux64-160.0.8195.19.zip",
  bytes: 137_509_322,
  sha256: "0809928b7d89fff5fbb0f135afd93b950be8d4260631eda83f9ab7bda23e5e2b",
} as const;

/**
 * Bibliotecas do sistema que o Chromium usa e que faltam num Ubuntu/WSL limpo
 * (lista do Playwright). Ubuntu 24.04+ e Debian 13+ renomearam algumas com `t64`,
 * e o apt não aceita o nome antigo ("virtual package"): a lista sai do sistema.
 */
const BROWSER_PACKAGES = [
  "libasound2",
  "libatk-bridge2.0-0",
  "libatk1.0-0",
  "libatspi2.0-0",
  "libcairo2",
  "libcups2",
  "libdbus-1-3",
  "libdrm2",
  "libgbm1",
  "libglib2.0-0",
  "libnspr4",
  "libnss3",
  "libpango-1.0-0",
  "libx11-6",
  "libxcb1",
  "libxcomposite1",
  "libxdamage1",
  "libxext6",
  "libxfixes3",
  "libxkbcommon0",
  "libxrandr2",
] as const;
const RENAMED_T64: ReadonlySet<string> = new Set([
  "libasound2",
  "libatk-bridge2.0-0",
  "libatk1.0-0",
  "libatspi2.0-0",
  "libcups2",
  "libglib2.0-0",
]);
const T64_SINCE: Readonly<Record<string, number>> = { ubuntu: 24.04, debian: 13 };

/** `ID` e `VERSION_ID` do /etc/os-release decidem se os nomes levam `t64`; desconhecido usa o atual. */
export function browserSystemPackages(osRelease: string): string[] {
  const field = (name: string) =>
    new RegExp(`^${name}="?([^"\n]*)"?`, "m").exec(osRelease)?.[1] ?? "";
  const since = T64_SINCE[field("ID")];
  const version = Number.parseFloat(field("VERSION_ID"));
  const useT64 = since === undefined || Number.isNaN(version) || version >= since;
  return BROWSER_PACKAGES.map((name) => (useT64 && RENAMED_T64.has(name) ? `${name}t64` : name));
}

export function browserAptCommand(osRelease: string): string {
  return `sudo apt install -y ${browserSystemPackages(osRelease).join(" ")}`;
}

/** Comando do apt para a máquina atual; sem /etc/os-release, assume Ubuntu recente. */
export async function currentBrowserAptCommand(): Promise<string> {
  const osRelease = await Bun.file("/etc/os-release")
    .text()
    .catch(() => "");
  return browserAptCommand(osRelease);
}

/** Só há build fixado para Linux x64, a plataforma do sime (WSL2 e Linux nativo). */
export function isBrowserPlatformSupported(
  platform: string = process.platform,
  arch: string = process.arch,
): boolean {
  return platform === "linux" && arch === "x64";
}

export function browserInstallDir(runtimeDir: string): string {
  return join(runtimeDir, "chromium", BROWSER_BUILD.browserVersion);
}

export function browserExecutablePath(runtimeDir: string): string {
  return join(
    browserInstallDir(runtimeDir),
    "chrome-headless-shell-linux64",
    "chrome-headless-shell",
  );
}
