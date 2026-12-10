import { lookup as dnsLookup } from "node:dns/promises";
import { isIP } from "node:net";

/** Resolve um nome para todos os endereços dele; injetável para os testes não usarem DNS real. */
export type HostLookup = (hostname: string) => Promise<readonly string[]>;

export class SsrfBlockedError extends Error {}

const ALLOWED_PROTOCOLS: ReadonlySet<string> = new Set(["http:", "https:"]);
const IPV4_PARTS = 4;
const IPV6_GROUPS = 8;
const MAX_IPV4_OCTET = 255;
const MAPPED_PREFIX_GROUPS = 5;

type Ipv4Range = Readonly<{ base: number; bits: number }>;

function ipv4Range(text: string, bits: number): Ipv4Range {
  return { base: parseIpv4(text) ?? 0, bits };
}

/** Faixas que nunca devem ser alcançadas por uma página: privadas, loopback, link-local, metadata etc. */
const BLOCKED_IPV4: readonly Ipv4Range[] = [
  ipv4Range("0.0.0.0", 8),
  ipv4Range("10.0.0.0", 8),
  ipv4Range("100.64.0.0", 10),
  ipv4Range("127.0.0.0", 8),
  ipv4Range("169.254.0.0", 16),
  ipv4Range("172.16.0.0", 12),
  ipv4Range("192.0.0.0", 24),
  ipv4Range("192.168.0.0", 16),
  ipv4Range("198.18.0.0", 15),
  ipv4Range("224.0.0.0", 4),
  ipv4Range("240.0.0.0", 4),
];

/** IPv4 em notação de quatro octetos decimais; qualquer outra forma devolve undefined. */
export function parseIpv4(text: string): number | undefined {
  const parts = text.split(".");
  if (parts.length !== IPV4_PARTS) return undefined;
  let value = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part) || Number(part) > MAX_IPV4_OCTET) return undefined;
    value = value * 256 + Number(part);
  }
  return value;
}

function isBlockedIpv4(value: number): boolean {
  return BLOCKED_IPV4.some(({ base, bits }) => {
    const size = 2 ** (32 - bits);
    return Math.floor(value / size) === Math.floor(base / size);
  });
}

function expandIpv4Tail(groups: string[]): string[] | undefined {
  const last = groups.at(-1) ?? "";
  if (!last.includes(".")) return groups;
  const value = parseIpv4(last);
  if (value === undefined) return undefined;
  const high = Math.floor(value / 65_536).toString(16);
  const low = (value % 65_536).toString(16);
  return [...groups.slice(0, -1), high, low];
}

function splitHalves(text: string): { head: string[]; tail: string[] } | undefined {
  const halves = text.split("::");
  if (halves.length > 2) return undefined;
  const head = halves[0] ? (expandIpv4Tail(halves[0].split(":")) ?? []) : [];
  const tail = halves[1] ? (expandIpv4Tail(halves[1].split(":")) ?? []) : [];
  const broken = (halves[0] && !head.length) || (halves[1] && !tail.length);
  return broken ? undefined : { head, tail };
}

/** IPv6 como oito grupos de 16 bits; aceita `::`, cauda IPv4 e ignora a zona (`%eth0`). */
export function parseIpv6(raw: string): number[] | undefined {
  const text = raw.split("%")[0] ?? "";
  const halves = splitHalves(text);
  if (!halves) return undefined;
  const hasGap = text.includes("::");
  const missing = IPV6_GROUPS - halves.head.length - halves.tail.length;
  if (hasGap ? missing < 1 : missing !== 0) return undefined;
  const zeros = hasGap ? new Array<string>(missing).fill("0") : [];
  const groups = [...halves.head, ...zeros, ...halves.tail].map((group) =>
    /^[0-9a-f]{1,4}$/i.test(group) ? Number.parseInt(group, 16) : Number.NaN,
  );
  return groups.some(Number.isNaN) ? undefined : groups;
}

function embeddedIpv4(groups: readonly number[], from: number): number {
  return (groups[from] ?? 0) * 65_536 + (groups[from + 1] ?? 0);
}

function isBlockedIpv6(groups: readonly number[]): boolean {
  const first = groups[0] ?? 0;
  const leadingZeros = groups.slice(0, MAPPED_PREFIX_GROUPS).every((group) => group === 0);
  if (leadingZeros && groups[5] === 0xffff) return isBlockedIpv4(embeddedIpv4(groups, 6));
  // `::` e `::1` (loopback) caem aqui; `::a.b.c.d` (compatível, obsoleto) vale pelo IPv4 embutido.
  if (leadingZeros && groups[5] === 0) {
    const embedded = embeddedIpv4(groups, 6);
    return embedded < 2 || isBlockedIpv4(embedded);
  }
  if (first === 0x64 && groups[1] === 0xff9b) return isBlockedIpv4(embeddedIpv4(groups, 6));
  if (first === 0x2002) return isBlockedIpv4(embeddedIpv4(groups, 1));
  if ((first & 0xfe00) === 0xfc00) return true;
  if ((first & 0xffc0) === 0xfe80 || (first & 0xffc0) === 0xfec0) return true;
  return (first & 0xff00) === 0xff00;
}

/** True quando o endereço (IPv4 ou IPv6 em texto) aponta para rede interna ou reservada. Inválido conta como bloqueado. */
export function isBlockedAddress(address: string): boolean {
  const version = isIP(address.split("%")[0] ?? "");
  if (version === 4) return isBlockedIpv4(parseIpv4(address) ?? 0);
  const groups = version === 6 ? parseIpv6(address) : undefined;
  return groups === undefined ? true : isBlockedIpv6(groups);
}

function isLocalName(hostname: string): boolean {
  return hostname === "localhost" || hostname.endsWith(".localhost");
}

const defaultLookup: HostLookup = async (hostname) => {
  const records = await dnsLookup(hostname, { all: true });
  return records.map((record) => record.address);
};

function stripBrackets(hostname: string): string {
  const bare = hostname.startsWith("[") ? hostname.slice(1, -1) : hostname;
  return bare.endsWith(".") ? bare.slice(0, -1) : bare;
}

async function resolveAddresses(host: string, lookup: HostLookup): Promise<readonly string[]> {
  if (isIP(host) !== 0) return [host];
  try {
    return await lookup(host);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new SsrfBlockedError(`Não consegui resolver o endereço de "${host}": ${reason}`);
  }
}

/**
 * Libera a URL só se for http(s) e TODO endereço resolvido for público.
 *
 * Limitação conhecida (rebinding): entre esta checagem e o connect do fetch existe uma
 * janela em que um DNS malicioso pode responder outro IP. O fetch do Bun não permite fixar
 * o IP resolvido e não contornamos com socket cru (ADR 0006).
 */
export async function assertPublicUrl(url: URL, lookup: HostLookup = defaultLookup): Promise<void> {
  await resolvePublicAddresses(url, lookup);
}

/**
 * Mesma checagem de `assertPublicUrl`, devolvendo os endereços aprovados. Quem
 * conecta direto num deles (o proxy do navegador) fecha a janela de rebinding.
 */
export async function resolvePublicAddresses(
  url: URL,
  lookup: HostLookup = defaultLookup,
): Promise<readonly string[]> {
  if (!ALLOWED_PROTOCOLS.has(url.protocol)) {
    throw new SsrfBlockedError(
      `Protocolo não permitido: recebi "${url.protocol}"; só http: e https:.`,
    );
  }
  const host = stripBrackets(url.hostname);
  if (isLocalName(host)) throw new SsrfBlockedError(`Endereço bloqueado: "${host}" é local.`);
  const addresses = await resolveAddresses(host, lookup);
  const blocked = addresses.find(isBlockedAddress);
  if (addresses.length === 0 || blocked !== undefined) {
    throw new SsrfBlockedError(
      `Endereço bloqueado: "${host}" aponta para ${blocked ?? "nenhum endereço"} (rede interna ou reservada).`,
    );
  }
  return addresses;
}
