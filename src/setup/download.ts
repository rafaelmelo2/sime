import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdir, open, rename, rm, stat, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { z } from "zod";

export type FetchFn = (input: string, init?: RequestInit) => Promise<Response>;

export type DownloadProgress = Readonly<{ downloadedBytes: number; totalBytes?: number }>;

export type DownloadRequest = Readonly<{
  url: string;
  destination: string;
  sha256: string;
  expectedBytes?: number;
  onProgress?: (progress: DownloadProgress) => void;
  fetchFn?: FetchFn;
}>;

const MarkerSchema = z.object({ sha256: z.string(), size: z.number(), mtimeMs: z.number() });
const HTTP_OK = 200;
const HTTP_PARTIAL = 206;
const HTTP_RANGE_NOT_SATISFIABLE = 416;

const markerPath = (destination: string) => `${destination}.verified`;
const partPath = (destination: string) => `${destination}.part`;

export async function hashFile(file: string): Promise<string> {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest("hex");
}

async function sizeOrUndefined(file: string): Promise<number | undefined> {
  try {
    return (await stat(file)).size;
  } catch {
    return undefined;
  }
}

async function writeMarker(destination: string, sha256: string): Promise<void> {
  const info = await stat(destination);
  const marker = { sha256, size: info.size, mtimeMs: info.mtimeMs };
  await writeFile(markerPath(destination), JSON.stringify(marker));
}

async function hasValidMarker(destination: string, sha256: string): Promise<boolean> {
  try {
    const info = await stat(destination);
    const raw = await Bun.file(markerPath(destination)).json();
    const marker = MarkerSchema.parse(raw);
    return marker.sha256 === sha256 && marker.size === info.size && marker.mtimeMs === info.mtimeMs;
  } catch {
    return false;
  }
}

/** Arquivo corrompido ou adulterado é apagado para ser baixado de novo. */
async function isDestinationVerified(destination: string, sha256: string): Promise<boolean> {
  if ((await sizeOrUndefined(destination)) === undefined) return false;
  if (await hasValidMarker(destination, sha256)) return true;
  if ((await hashFile(destination)) === sha256) {
    await writeMarker(destination, sha256);
    return true;
  }
  await rm(destination, { force: true });
  return false;
}

async function requestRange(request: DownloadRequest, offset: number): Promise<Response> {
  const fetchFn = request.fetchFn ?? fetch;
  const headers = offset > 0 ? { Range: `bytes=${offset}-` } : undefined;
  return fetchFn(request.url, { headers });
}

function totalFromResponse(response: Response, offset: number): number | undefined {
  const length = Number(response.headers.get("content-length"));
  return Number.isFinite(length) && length > 0 ? length + offset : undefined;
}

async function writeBody(
  response: Response,
  request: DownloadRequest,
  offset: number,
): Promise<void> {
  if (!response.body) throw new Error(`Resposta sem corpo ao baixar ${request.url}`);
  const totalBytes = totalFromResponse(response, offset);
  const handle = await open(partPath(request.destination), offset > 0 ? "a" : "w");
  let downloadedBytes = offset;
  try {
    const reader = response.body.getReader();
    for (let next = await reader.read(); !next.done; next = await reader.read()) {
      await handle.write(next.value);
      downloadedBytes += next.value.byteLength;
      request.onProgress?.({ downloadedBytes, totalBytes });
    }
  } finally {
    await handle.close();
  }
}

async function downloadToPart(request: DownloadRequest, offset: number): Promise<void> {
  const response = await requestRange(request, offset);
  if (response.status === HTTP_RANGE_NOT_SATISFIABLE && offset > 0) {
    await rm(partPath(request.destination), { force: true });
    return downloadToPart(request, 0);
  }
  if (response.status !== HTTP_OK && response.status !== HTTP_PARTIAL) {
    throw new Error(`Download de ${request.url} falhou: status ${response.status}, esperado 200`);
  }
  // Status 200 com Range pedido: o servidor ignorou e reenviou tudo.
  await writeBody(response, request, response.status === HTTP_PARTIAL ? offset : 0);
}

async function verifyPart(request: DownloadRequest): Promise<void> {
  const part = partPath(request.destination);
  const size = await sizeOrUndefined(part);
  if (request.expectedBytes !== undefined && size !== request.expectedBytes) {
    await rm(part, { force: true });
    throw new Error(
      `Tamanho de ${request.url} difere: esperado ${request.expectedBytes} bytes, obtido ${size}`,
    );
  }
  const actual = await hashFile(part);
  if (actual !== request.sha256) {
    await rm(part, { force: true });
    throw new Error(
      `SHA-256 de ${request.url} difere: esperado ${request.sha256}, obtido ${actual}`,
    );
  }
}

/** Retomável (.part + Range), verificado em streaming e idempotente (marcador .verified). */
export async function downloadVerified(request: DownloadRequest): Promise<void> {
  await mkdir(dirname(request.destination), { recursive: true });
  if (await isDestinationVerified(request.destination, request.sha256)) return;
  const offset = (await sizeOrUndefined(partPath(request.destination))) ?? 0;
  await downloadToPart(request, offset);
  await verifyPart(request);
  await rename(partPath(request.destination), request.destination);
  await writeMarker(request.destination, request.sha256);
}
