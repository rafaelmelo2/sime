import { afterEach, expect, test } from "bun:test";
import {
  type GuardProxy,
  parseProxyTarget,
  rewriteForwardHead,
  startGuardProxy,
} from "../../src/web/guard-proxy.ts";
import type { HostLookup } from "../../src/web/ssrf-guard.ts";

const PUBLIC_IP = "93.184.216.34";
const fakeDns: HostLookup = async (host) => {
  if (host === "site.test") return [PUBLIC_IP];
  if (host === "interno.test") return ["10.0.0.5"];
  throw new Error(`nome desconhecido: ${host}`);
};

let proxy: GuardProxy | undefined;
let origin: ReturnType<typeof Bun.serve> | undefined;
afterEach(() => {
  proxy?.close();
  origin?.stop(true);
});

/** Conversa crua com o proxy, como o Chromium faz: escreve e junta tudo até a conexão fechar. */
async function talk(server: string, payload: string, closeAfterMs = 1500): Promise<string> {
  const { port } = new URL(server);
  const chunks: Buffer[] = [];
  const done = Promise.withResolvers<void>();
  const socket = await Bun.connect({
    hostname: "127.0.0.1",
    port: Number(port),
    socket: {
      data: (_socket, chunk) => void chunks.push(Buffer.from(chunk)),
      close: () => done.resolve(),
      error: () => done.resolve(),
    },
  });
  socket.write(payload);
  const timer = setTimeout(() => socket.end(), closeAfterMs);
  await done.promise;
  clearTimeout(timer);
  return Buffer.concat(chunks).toString();
}

test("interpreta CONNECT e URL absoluta; recusa outros protocolos", () => {
  expect(parseProxyTarget("CONNECT site.test:8443 HTTP/1.1")).toMatchObject({
    kind: "tunnel",
    port: 8443,
  });
  const forward = parseProxyTarget("GET http://site.test/a?b=1 HTTP/1.1");
  expect(forward.kind).toBe("forward");
  expect(forward.port).toBe(80);
  expect(() => parseProxyTarget("GET ftp://site.test/ HTTP/1.1")).toThrow(
    "Protocolo não permitido",
  );
  expect(() => parseProxyTarget("lixo")).toThrow("Pedido malformado");
});

test("reescreve o pedido para a origem, sem cabeçalhos de proxy", () => {
  const head =
    "GET http://site.test/a?b=1 HTTP/1.1\r\nHost: site.test\r\nProxy-Connection: keep-alive\r\nAccept: */*\r\n\r\n";
  const rewritten = rewriteForwardHead(head, new URL("http://site.test/a?b=1"));
  expect(rewritten).toBe(
    "GET /a?b=1 HTTP/1.1\r\nHost: site.test\r\nAccept: */*\r\nConnection: close\r\n\r\n",
  );
});

test("bloqueia loopback, metadata e nome que resolve para rede interna", async () => {
  proxy = startGuardProxy({ lookup: fakeDns });
  const loopback = await talk(
    proxy.server,
    "CONNECT 127.0.0.1:80 HTTP/1.1\r\nHost: 127.0.0.1:80\r\n\r\n",
  );
  expect(loopback).toStartWith("HTTP/1.1 403");
  const metadata = await talk(
    proxy.server,
    "GET http://169.254.169.254/latest/meta-data/ HTTP/1.1\r\nHost: 169.254.169.254\r\n\r\n",
  );
  expect(metadata).toStartWith("HTTP/1.1 403");
  expect(metadata).toContain("169.254.169.254");
  const rebound = await talk(proxy.server, "CONNECT interno.test:443 HTTP/1.1\r\n\r\n");
  expect(rebound).toStartWith("HTTP/1.1 403");
  expect(proxy.blocked().map((entry) => entry.host)).toEqual([
    "127.0.0.1",
    "169.254.169.254",
    "interno.test",
  ]);
});

test("endereço aprovado: encaminha HTTP e abre túnel no IP que a guarda liberou", async () => {
  origin = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch: (request) => new Response(`ok ${new URL(request.url).pathname}`),
  });
  const dialed: string[] = [];
  proxy = startGuardProxy({
    lookup: fakeDns,
    dial: (address, port) => {
      dialed.push(`${address}:${port}`);
      return { hostname: "127.0.0.1", port: origin?.port ?? 0 };
    },
  });
  const forward = await talk(
    proxy.server,
    "GET http://site.test/pagina HTTP/1.1\r\nHost: site.test\r\n\r\n",
  );
  expect(forward).toStartWith("HTTP/1.1 200");
  expect(forward).toContain("ok /pagina");
  const tunnel = await talk(
    proxy.server,
    "CONNECT site.test:443 HTTP/1.1\r\n\r\nGET /tunel HTTP/1.1\r\nHost: site.test\r\nConnection: close\r\n\r\n",
  );
  expect(tunnel).toStartWith("HTTP/1.1 200 Connection Established");
  expect(tunnel).toContain("ok /tunel");
  expect(dialed).toEqual([`${PUBLIC_IP}:80`, `${PUBLIC_IP}:443`]);
});
