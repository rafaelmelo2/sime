import { describe, expect, test } from "bun:test";
import {
  assertPublicUrl,
  type HostLookup,
  isBlockedAddress,
  SsrfBlockedError,
} from "../../src/web/ssrf-guard.ts";

const BLOCKED = [
  "0.0.0.0",
  "0.1.2.3",
  "10.0.0.1",
  "100.64.0.1",
  "100.127.255.254",
  "127.0.0.1",
  "127.255.255.255",
  "169.254.169.254",
  "172.16.0.1",
  "172.31.255.255",
  "192.0.0.1",
  "192.168.1.10",
  "198.18.0.1",
  "224.0.0.1",
  "239.255.255.250",
  "255.255.255.255",
  "::",
  "::1",
  "fd00:ec2::254",
  "fc00::1",
  "fe80::1",
  "fe80::1%eth0",
  "ff02::1",
  "::ffff:127.0.0.1",
  "::ffff:7f00:1",
  "::ffff:10.1.2.3",
  "::ffff:a9fe:a9fe",
  "::127.0.0.1",
  "64:ff9b::7f00:1",
  "2002:7f00:1::1",
  "not-an-ip",
];

const ALLOWED = [
  "8.8.8.8",
  "1.1.1.1",
  "93.184.216.34",
  "100.63.255.255",
  "100.128.0.1",
  "172.15.255.255",
  "172.32.0.1",
  "169.253.1.1",
  "192.169.0.1",
  "198.20.0.1",
  "223.255.255.255",
  "2606:4700:4700::1111",
  "2001:4860:4860::8888",
  "::ffff:8.8.8.8",
  "64:ff9b::808:808",
];

describe("isBlockedAddress", () => {
  test.each(BLOCKED)("bloqueia %s", (address) => {
    expect(isBlockedAddress(address)).toBe(true);
  });

  test.each(ALLOWED)("libera %s", (address) => {
    expect(isBlockedAddress(address)).toBe(false);
  });
});

const lookupOf =
  (...addresses: string[]): HostLookup =>
  async () =>
    addresses;

describe("assertPublicUrl", () => {
  test("libera host que resolve só para IP público", async () => {
    await assertPublicUrl(new URL("https://exemplo.test/x"), lookupOf("93.184.216.34"));
  });

  test("bloqueia se QUALQUER endereço resolvido for privado", async () => {
    const blocked = assertPublicUrl(
      new URL("https://misto.test/"),
      lookupOf("93.184.216.34", "10.0.0.5"),
    );
    await expect(blocked).rejects.toBeInstanceOf(SsrfBlockedError);
  });

  test("protocolos que não são http(s) são recusados", async () => {
    for (const url of ["file:///etc/passwd", "ftp://exemplo.test/", "gopher://exemplo.test/"]) {
      await expect(assertPublicUrl(new URL(url), lookupOf("93.184.216.34"))).rejects.toThrow(
        "Protocolo não permitido",
      );
    }
  });

  test("IP literal e localhost são julgados sem consultar o DNS", async () => {
    const neverCalled: HostLookup = async () => {
      throw new Error("DNS não deveria ser usado");
    };
    for (const url of [
      "http://127.0.0.1/",
      "http://169.254.169.254/latest/meta-data/",
      "http://[::1]:8080/",
      "http://[fd00:ec2::254]/",
      "http://localhost:3000/",
      "http://app.localhost/",
      "http://2130706433/",
      "http://0x7f.1/",
    ]) {
      await expect(assertPublicUrl(new URL(url), neverCalled)).rejects.toBeInstanceOf(
        SsrfBlockedError,
      );
    }
  });

  test("falha de DNS vira erro de bloqueio com o host", async () => {
    const failing: HostLookup = async () => {
      throw new Error("ENOTFOUND");
    };
    await expect(assertPublicUrl(new URL("https://nao-existe.test/"), failing)).rejects.toThrow(
      "nao-existe.test",
    );
  });
});
