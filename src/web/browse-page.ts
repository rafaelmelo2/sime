import { existsSync } from "node:fs";
import type { Browser, Route } from "playwright-core";
import { type BlockedRequest, startGuardProxy } from "./guard-proxy.ts";
import { htmlToText, type PageText } from "./html-to-text.ts";
import { assertPublicUrl, type HostLookup, SsrfBlockedError } from "./ssrf-guard.ts";

/**
 * Abre uma página num Chromium sem janela para ler o que o JavaScript monta
 * (ADR 0007). Um navegador e um contexto novos por chamada, fechados no fim.
 * Todo pedido de rede sai pelo proxy com guarda SSRF; a interceptação de rotas
 * ainda corta o que não serve para ler texto (imagem, mídia, fonte).
 */

export const BROWSE_TIMEOUT_MS = 20_000;
/** Depois do DOM pronto, espera a rede acalmar por no máximo isso: SPA costuma buscar dados. */
export const BROWSE_SETTLE_MS = 4000;
export const MAX_BROWSE_HTML_CHARS = 2_000_000;
const SKIPPED_RESOURCES: ReadonlySet<string> = new Set(["image", "media", "font"]);
const BROWSER_ARGS = [
  // Sem isso o Chromium manda loopback direto, sem passar pelo proxy.
  "--proxy-bypass-list=<-loopback>",
  "--disable-quic",
  // WebRTC só por TCP via proxy: UDP direto escaparia da guarda.
  "--force-webrtc-ip-handling-policy=disable_non_proxied_udp",
  "--webrtc-ip-handling-policy=disable_non_proxied_udp",
  "--dns-prefetch-disable",
] as const;
const MISSING_LIBRARY = /error while loading shared libraries: ([^:\s]+)/;

export class BrowserUnavailableError extends Error {}

export type BrowsePageOptions = Readonly<{
  signal: AbortSignal;
  executablePath: string;
  /** Injetável só para os testes; o padrão é o DNS do sistema. */
  lookup?: HostLookup;
  timeoutMs?: number;
}>;

export type BrowsedPage = PageText & Readonly<{ finalUrl: string; isTruncated: boolean }>;

/** Traduz a falha de abrir o Chromium; biblioteca do sistema faltando é o caso comum no WSL. */
export function describeLaunchFailure(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  const library = MISSING_LIBRARY.exec(message)?.[1];
  if (library) return `Falta a biblioteca do sistema ${library} para o navegador.`;
  return `O navegador não abriu: ${message.split("\n")[0]}`;
}

/** Abre o Chromium com o proxy de guarda; erro de abertura vira `BrowserUnavailableError`. */
export async function launchBrowser(
  executablePath: string,
  proxyServer?: string,
): Promise<Browser> {
  if (!existsSync(executablePath)) {
    throw new BrowserUnavailableError(
      `Navegador não instalado (esperado em ${executablePath}); rode: sime setup`,
    );
  }
  // Import tardio: o pacote é grande e só carrega quando o navegador é usado.
  const { chromium } = await import("playwright-core");
  try {
    return await chromium.launch({
      executablePath,
      headless: true,
      args: [...BROWSER_ARGS, ...(proxyServer ? [`--proxy-server=${proxyServer}`] : [])],
      timeout: BROWSE_TIMEOUT_MS,
    });
  } catch (error) {
    throw new BrowserUnavailableError(`${describeLaunchFailure(error)} Rode: sime doctor`);
  }
}

/** Abre `about:blank` e fecha: confirma que o Chromium roda nesta máquina. */
export async function probeBrowser(executablePath: string): Promise<void> {
  const browser = await launchBrowser(executablePath);
  try {
    const page = await browser.newPage();
    await page.goto("about:blank");
  } finally {
    await browser.close();
  }
}

function parseUrl(rawUrl: string): URL {
  try {
    return new URL(rawUrl);
  } catch {
    throw new Error(
      `URL inválida: recebi "${rawUrl}"; esperado algo como https://exemplo.com/pagina.`,
    );
  }
}

async function routeRequest(route: Route): Promise<void> {
  const request = route.request();
  const protocol = new URL(request.url()).protocol;
  const isWeb = protocol === "http:" || protocol === "https:";
  if (!isWeb || SKIPPED_RESOURCES.has(request.resourceType()))
    return route.abort("blockedbyclient");
  return route.continue();
}

function explainNavigationError(
  error: unknown,
  blocked: readonly BlockedRequest[],
  timeoutMs: number,
): Error {
  // Nada carregou ainda quando a navegação falha: um bloqueio aqui é o do documento.
  if (blocked[0]) return new SsrfBlockedError(blocked[0].reason);
  const message = error instanceof Error ? error.message : String(error);
  if (/Download is starting/i.test(message)) {
    return new Error(
      "A URL é um download, não uma página; downloads são bloqueados. Use web_fetch.",
    );
  }
  if (/Timeout/i.test(message))
    return new Error(`Tempo esgotado: a página não carregou em ${timeoutMs / 1000}s.`);
  return new Error(`Falha ao abrir a página: ${message.split("\n")[0]}`);
}

async function readPage(
  browser: Browser,
  url: URL,
  timeoutMs: number,
  blocked: () => readonly BlockedRequest[],
) {
  const context = await browser.newContext({ acceptDownloads: false, serviceWorkers: "block" });
  context.setDefaultTimeout(timeoutMs);
  await context.route("**/*", routeRequest);
  await context.routeWebSocket(/.*/, (socket) => socket.close({ code: 1008, reason: "bloqueado" }));
  const page = await context.newPage();
  let status = 0;
  try {
    status =
      (
        await page.goto(url.href, { waitUntil: "domcontentloaded", timeout: timeoutMs })
      )?.status() ?? 0;
  } catch (error) {
    throw explainNavigationError(error, blocked(), timeoutMs);
  }
  if (status >= 400) {
    // Redirect para a rede interna: o proxy responde 403 no lugar do destino.
    const host = new URL(page.url()).hostname;
    const block = blocked().find((entry) => entry.host === host);
    throw block
      ? new SsrfBlockedError(block.reason)
      : new Error(`${page.url()} respondeu HTTP ${status}.`);
  }
  await page.waitForLoadState("networkidle", { timeout: BROWSE_SETTLE_MS }).catch(() => undefined);
  return { html: await page.content(), finalUrl: page.url() };
}

/** Texto da página depois do JavaScript, pelo mesmo conversor do `web_fetch`. */
export async function browsePage(rawUrl: string, options: BrowsePageOptions): Promise<BrowsedPage> {
  const url = parseUrl(rawUrl);
  await assertPublicUrl(url, options.lookup);
  const timeoutMs = options.timeoutMs ?? BROWSE_TIMEOUT_MS;
  const proxy = startGuardProxy(options.lookup ? { lookup: options.lookup } : {});
  let browser: Browser | undefined;
  const stop = () => void browser?.close();
  options.signal.addEventListener("abort", stop, { once: true });
  try {
    browser = await launchBrowser(options.executablePath, proxy.server);
    const { html, finalUrl } = await readPage(browser, url, timeoutMs, proxy.blocked);
    const isTruncated = html.length > MAX_BROWSE_HTML_CHARS;
    return { finalUrl, isTruncated, ...htmlToText(html.slice(0, MAX_BROWSE_HTML_CHARS)) };
  } catch (error) {
    if (options.signal.aborted) throw new Error("Navegação cancelada.");
    throw error;
  } finally {
    options.signal.removeEventListener("abort", stop);
    await browser?.close().catch(() => undefined);
    proxy.close();
  }
}
