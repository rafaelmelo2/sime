import { extractPdf } from "../context/pdf-extract.ts";
import { htmlToText } from "./html-to-text.ts";
import { assertPublicUrl, type HostLookup } from "./ssrf-guard.ts";

export const MAX_REDIRECTS = 5;
export const FETCH_TIMEOUT_MS = 15_000;
export const MAX_PAGE_BYTES = 2_000_000;
/** User-Agent genérico: não carrega dado do usuário nem da máquina. */
export const WEB_USER_AGENT = "sime/0.1";

const TEXT_TYPES: ReadonlySet<string> = new Set([
  "text/html",
  "text/plain",
  "application/json",
  "text/markdown",
  "application/xml",
]);
const PDF_TYPE = "application/pdf";
const REDIRECT_STATUSES: ReadonlySet<number> = new Set([301, 302, 303, 307, 308]);

export type FetchPageOptions = Readonly<{
  /** Sinal da ferramenta (cancelamento pelo usuário); o timeout é combinado a ele. */
  signal: AbortSignal;
  /** Injetáveis só para os testes: DNS falso e fetch que aponta para um servidor local. */
  lookup?: HostLookup;
  fetcher?: typeof fetch;
  timeoutMs?: number;
  maxBytes?: number;
}>;

export type FetchedPage = Readonly<{
  finalUrl: string;
  title: string;
  text: string;
  contentType: string;
  /** True quando o corpo passou do limite e foi cortado. */
  isTruncated: boolean;
}>;

function parseUrl(rawUrl: string): URL {
  try {
    return new URL(rawUrl);
  } catch {
    throw new Error(
      `URL inválida: recebi "${rawUrl}"; esperado algo como https://exemplo.com/pagina.`,
    );
  }
}

async function followRedirects(
  start: URL,
  options: FetchPageOptions,
  signal: AbortSignal,
): Promise<{ response: Response; url: URL }> {
  const fetcher = options.fetcher ?? fetch;
  let url = start;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    // Cada salto é revalidado: um site público pode redirecionar para a rede interna.
    await assertPublicUrl(url, options.lookup);
    const response = await fetcher(url, {
      redirect: "manual",
      signal,
      headers: {
        "user-agent": WEB_USER_AGENT,
        accept: "text/html,text/plain,application/json,*/*;q=0.5",
      },
    });
    const location = response.headers.get("location");
    if (!REDIRECT_STATUSES.has(response.status) || !location) return { response, url };
    await response.body?.cancel();
    url = new URL(location, url);
  }
  throw new Error(
    `Redirecionamentos demais: mais de ${MAX_REDIRECTS} saltos a partir de ${start.href}.`,
  );
}

type BodyBytes = Readonly<{ bytes: Uint8Array; isTruncated: boolean }>;

async function readLimited(response: Response, maxBytes: number): Promise<BodyBytes> {
  const reader = response.body?.getReader();
  if (!reader) return { bytes: new Uint8Array(), isTruncated: false };
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (total <= maxBytes) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    total += value.byteLength;
  }
  const isTruncated = total > maxBytes;
  if (isTruncated) await reader.cancel();
  return { bytes: Buffer.concat(chunks).subarray(0, maxBytes), isTruncated };
}

/** Só UTF-8 e Latin-1 (comum em sites brasileiros antigos); qualquer outro charset cai em UTF-8. */
function decodeBody(bytes: Uint8Array, contentTypeHeader: string): string {
  const charset = /charset=["']?([\w-]+)/i.exec(contentTypeHeader)?.[1]?.toLowerCase() ?? "";
  const isLatin1 = charset === "iso-8859-1" || charset === "latin1" || charset === "windows-1252";
  return new TextDecoder(isLatin1 ? "windows-1252" : "utf-8").decode(bytes);
}

async function extractPdfText(body: BodyBytes, maxBytes: number): Promise<string> {
  if (body.isTruncated) {
    throw new Error(
      `PDF maior que o limite de ${maxBytes} bytes; baixe o arquivo e use read_file.`,
    );
  }
  const extracted = await extractPdf(body.bytes);
  return extracted.chunks.map((chunk) => chunk.text).join("\n\n");
}

function toPage(url: URL, contentType: string, body: string, isTruncated: boolean): FetchedPage {
  const isHtml = contentType === "text/html";
  const page = isHtml ? htmlToText(body) : { title: "", text: body.trim() };
  return { finalUrl: url.href, contentType, isTruncated, ...page };
}

async function readPage(response: Response, url: URL, maxBytes: number): Promise<FetchedPage> {
  if (!response.ok) throw new Error(`${url.href} respondeu HTTP ${response.status}.`);
  const header = response.headers.get("content-type") ?? "";
  const contentType = (header.split(";")[0] ?? "").trim().toLowerCase();
  const isPdf = contentType === PDF_TYPE;
  if (!isPdf && !TEXT_TYPES.has(contentType)) {
    await response.body?.cancel();
    throw new Error(
      `Tipo de conteúdo não suportado: recebi "${contentType || "desconhecido"}"; aceito: ${[...TEXT_TYPES, PDF_TYPE].join(", ")}.`,
    );
  }
  const body = await readLimited(response, maxBytes);
  if (isPdf) {
    return toPage(url, "text/plain", await extractPdfText(body, maxBytes), false);
  }
  return toPage(url, contentType, decodeBody(body.bytes, header), body.isTruncated);
}

/** Baixa uma página pública como texto. Erros dizem a operação, o valor e o esperado. */
export async function fetchPage(rawUrl: string, options: FetchPageOptions): Promise<FetchedPage> {
  const timeoutMs = options.timeoutMs ?? FETCH_TIMEOUT_MS;
  const timeout = AbortSignal.timeout(timeoutMs);
  const signal = AbortSignal.any([options.signal, timeout]);
  const maxBytes = options.maxBytes ?? MAX_PAGE_BYTES;
  try {
    const { response, url } = await followRedirects(parseUrl(rawUrl), options, signal);
    return await readPage(response, url, maxBytes);
  } catch (error) {
    if (timeout.aborted && !options.signal.aborted) {
      throw new Error(`Tempo esgotado: ${rawUrl} não respondeu em ${timeoutMs / 1000}s.`);
    }
    throw error;
  }
}
