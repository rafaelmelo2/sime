import type { Socket, TCPSocketListener } from "bun";
import { type HostLookup, resolvePublicAddresses, SsrfBlockedError } from "./ssrf-guard.ts";

/**
 * Proxy HTTP local por onde o Chromium do `web_browse` faz TODO pedido de rede
 * (ADR 0007). Cada conexão, inclusive cada salto de redirect, sub-recurso,
 * iframe, worker e WebSocket, passa pela guarda SSRF, e o proxy conecta no IP
 * que a guarda aprovou: o Chromium não resolve o destino por conta própria.
 * Interceptar rotas do Playwright não basta: os saltos de redirect não passam
 * pelo handler (medido; ver ADR 0007).
 */

const MAX_HEAD_BYTES = 16 * 1024;
const IDLE_TIMEOUT_SECONDS = 30;
const HEAD_END = Buffer.from("\r\n\r\n");
const DEFAULT_PORTS: Readonly<Record<string, number>> = { "http:": 80, "https:": 443 };
const HOP_HEADERS = /^(proxy-connection|proxy-authorization|connection|keep-alive):/i;

export type ProxyTarget = Readonly<{ kind: "tunnel" | "forward"; url: URL; port: number }>;

/** Destino do pedido: `CONNECT host:porta` (HTTPS, WebSocket seguro) ou URL absoluta `http://`. */
export function parseProxyTarget(requestLine: string): ProxyTarget {
  const [method, target] = requestLine.split(" ");
  if (!method || !target) {
    throw new SsrfBlockedError(`Pedido malformado ao proxy: recebi "${requestLine.slice(0, 80)}".`);
  }
  const isTunnel = method.toUpperCase() === "CONNECT";
  let url: URL;
  try {
    url = new URL(isTunnel ? `https://${target}` : target);
  } catch {
    throw new SsrfBlockedError(`Destino inválido no proxy: recebi "${target.slice(0, 80)}".`);
  }
  if (!isTunnel && url.protocol !== "http:") {
    throw new SsrfBlockedError(
      `Protocolo não permitido no proxy: recebi "${url.protocol}"; só http: e https:.`,
    );
  }
  const port = url.port ? Number(url.port) : (DEFAULT_PORTS[url.protocol] ?? 0);
  return { kind: isTunnel ? "tunnel" : "forward", url, port };
}

/** Pedido em forma absoluta vira forma de origem, sem cabeçalhos de proxy e com `Connection: close`. */
export function rewriteForwardHead(head: string, url: URL): string {
  const [requestLine = "", ...headers] = head.split("\r\n").filter((line) => line !== "");
  const [method, , version] = requestLine.split(" ");
  const kept = headers.filter((line) => !HOP_HEADERS.test(line));
  return `${method} ${url.pathname}${url.search} ${version}\r\n${[...kept, "Connection: close"].join("\r\n")}\r\n\r\n`;
}

type Writable = Readonly<{ write: (data: Uint8Array) => number; end: () => void }>;

/** Escrita com fila: o socket pode aceitar só parte do pedaço; o resto sai no `drain`. */
function createPipe(socket: Writable) {
  const pending: Uint8Array[] = [];
  let endWhenDrained = false;
  const flush = () => {
    while (pending.length > 0) {
      const chunk = pending[0] as Uint8Array;
      const written = socket.write(chunk);
      if (written < chunk.byteLength) {
        pending[0] = chunk.subarray(Math.max(0, written));
        return;
      }
      pending.shift();
    }
    if (endWhenDrained) socket.end();
  };
  return {
    send: (chunk: Uint8Array) => {
      pending.push(chunk);
      flush();
    },
    flush,
    end: () => {
      endWhenDrained = true;
      flush();
    },
  };
}
type Pipe = ReturnType<typeof createPipe>;

type ClientState = {
  head: Buffer;
  phase: "head" | "connecting" | "open" | "closed";
  early: Uint8Array[];
  toClient: Pipe;
  toUpstream?: Pipe;
  upstream?: Socket<UpstreamState>;
};
type UpstreamState = { client: Socket<ClientState> };

export type Dial = (address: string, port: number) => Readonly<{ hostname: string; port: number }>;

export type GuardProxyOptions = Readonly<{
  lookup?: HostLookup;
  /** Só para os testes: troca o endereço discado (aprovado pela guarda) por um servidor local. */
  dial?: Dial;
}>;

export type BlockedRequest = Readonly<{ host: string; reason: string }>;

export type GuardProxy = Readonly<{
  /** Endereço para o `--proxy-server` do Chromium. */
  server: string;
  /** Motivos dos bloqueios desta sessão, para a mensagem de erro da ferramenta. */
  blocked: () => readonly BlockedRequest[];
  close: () => void;
}>;

function respondAndClose(client: Socket<ClientState>, status: string, reason: string): void {
  const body = Buffer.from(reason);
  client.data.phase = "closed";
  client.data.toClient.send(
    Buffer.from(
      `HTTP/1.1 ${status}\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Length: ${body.byteLength}\r\nConnection: close\r\n\r\n`,
    ),
  );
  client.data.toClient.send(body);
  client.data.toClient.end();
}

const upstreamHandlers = {
  data: (socket: Socket<UpstreamState>, chunk: Uint8Array) =>
    socket.data.client.data.toClient.send(chunk),
  drain: (socket: Socket<UpstreamState>) => socket.data.client.data.toUpstream?.flush(),
  close: (socket: Socket<UpstreamState>) => socket.data.client.data.toClient.end(),
  error: (socket: Socket<UpstreamState>) => socket.data.client.data.toClient.end(),
};

async function openUpstream(
  client: Socket<ClientState>,
  target: ProxyTarget,
  addresses: readonly string[],
  options: GuardProxyOptions,
): Promise<void> {
  const address = addresses[0] as string;
  const destination = options.dial
    ? options.dial(address, target.port)
    : { hostname: address, port: target.port };
  const upstream = await Bun.connect<UpstreamState>({
    ...destination,
    data: { client },
    socket: upstreamHandlers,
  });
  if (client.data.phase === "closed") return void upstream.end();
  client.data.upstream = upstream;
  client.data.toUpstream = createPipe(upstream);
  client.data.phase = "open";
}

async function handleHead(
  client: Socket<ClientState>,
  options: GuardProxyOptions,
  recordBlock: (blocked: BlockedRequest) => void,
): Promise<void> {
  const state = client.data;
  const headEnd = state.head.indexOf(HEAD_END) + HEAD_END.byteLength;
  const head = state.head.subarray(0, headEnd).toString("latin1");
  const rest = state.head.subarray(headEnd);
  state.phase = "connecting";
  let host = "";
  try {
    const target = parseProxyTarget(head.slice(0, head.indexOf("\r\n")));
    host = target.url.hostname;
    const addresses = await resolvePublicAddresses(target.url, options.lookup);
    await openUpstream(client, target, addresses, options);
    if (target.kind === "tunnel") {
      state.toClient.send(Buffer.from("HTTP/1.1 200 Connection Established\r\n\r\n"));
    } else {
      state.toUpstream?.send(Buffer.from(rewriteForwardHead(head, target.url)));
    }
    for (const chunk of [rest, ...state.early])
      if (chunk.byteLength > 0) state.toUpstream?.send(chunk);
    state.early = [];
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    const isBlock = error instanceof SsrfBlockedError;
    if (isBlock) recordBlock({ host, reason });
    respondAndClose(client, isBlock ? "403 Forbidden" : "502 Bad Gateway", reason);
  }
}

function onClientData(
  client: Socket<ClientState>,
  chunk: Uint8Array,
  start: (client: Socket<ClientState>) => void,
): void {
  const state = client.data;
  if (state.phase === "open") return void state.toUpstream?.send(chunk);
  if (state.phase === "connecting") return void state.early.push(chunk);
  if (state.phase === "closed") return;
  state.head = Buffer.concat([state.head, chunk]);
  if (state.head.indexOf(HEAD_END) !== -1) return void start(client);
  if (state.head.byteLength > MAX_HEAD_BYTES) {
    respondAndClose(client, "431 Request Header Fields Too Large", "Cabeçalho grande demais.");
  }
}

/** Sobe o proxy em 127.0.0.1, porta livre. Fechar derruba todas as conexões. */
export function startGuardProxy(options: GuardProxyOptions = {}): GuardProxy {
  const blocked: BlockedRequest[] = [];
  const start = (client: Socket<ClientState>) =>
    void handleHead(client, options, (entry) => blocked.push(entry));
  const listener: TCPSocketListener<ClientState> = Bun.listen<ClientState>({
    hostname: "127.0.0.1",
    port: 0,
    socket: {
      open: (client) => {
        client.timeout(IDLE_TIMEOUT_SECONDS);
        client.data = {
          head: Buffer.alloc(0),
          phase: "head",
          early: [],
          toClient: createPipe(client),
        };
      },
      data: (client, chunk) => onClientData(client, chunk, start),
      drain: (client) => client.data.toClient.flush(),
      close: (client) => {
        client.data.phase = "closed";
        client.data.upstream?.end();
      },
      timeout: (client) => void client.end(),
      error: (client) => void client.end(),
    },
  });
  return {
    server: `http://127.0.0.1:${listener.port}`,
    blocked: () => [...blocked],
    close: () => listener.stop(true),
  };
}
