import { afterEach, beforeEach, expect, test } from "bun:test";
import { chmod, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { resolveSimePaths, type SimePaths } from "../../src/config/paths.ts";
import { ensureBrowser } from "../../src/setup/browser-step.ts";
import { BrowserUnavailableError } from "../../src/web/browse-page.ts";
import {
  BROWSER_BUILD,
  browserAptCommand,
  browserExecutablePath,
  isBrowserPlatformSupported,
} from "../../src/web/browser-build.ts";

let home: string;
let paths: SimePaths;
let lines: string[];
const report = (line: string) => lines.push(line);

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), "sime-browser-"));
  paths = resolveSimePaths({ SIME_HOME: home });
  lines = [];
});
afterEach(() => rm(home, { recursive: true, force: true }));

async function fakeInstalled(): Promise<string> {
  const executable = browserExecutablePath(paths.runtime);
  await mkdir(dirname(executable), { recursive: true });
  await writeFile(executable, "#!/bin/sh\n");
  await chmod(executable, 0o755);
  return executable;
}

test("build fixado casa com o playwright-core instalado", async () => {
  const pkg = await Bun.file("node_modules/playwright-core/package.json").json();
  const browsers = await Bun.file("node_modules/playwright-core/browsers.json").json();
  const shell = browsers.browsers.find(
    (entry: { name: string }) => entry.name === "chromium-headless-shell",
  );
  expect(pkg.version).toBe(BROWSER_BUILD.playwrightVersion);
  expect(shell.browserVersion).toBe(BROWSER_BUILD.browserVersion);
  expect(BROWSER_BUILD.url).toContain(BROWSER_BUILD.browserVersion);
  expect(browserExecutablePath(paths.runtime).startsWith(home)).toBe(true);
});

test("apt usa os nomes t64 no Ubuntu 24.04 e os antigos no 22.04", () => {
  const noble = browserAptCommand('ID=ubuntu\nVERSION_ID="24.04"\n');
  const jammy = browserAptCommand('ID=ubuntu\nVERSION_ID="22.04"\n');
  expect(noble).toStartWith("sudo apt install -y ");
  expect(noble).toContain("libasound2t64");
  expect(noble).toContain("libnss3");
  expect(jammy).toContain("libasound2 ");
  expect(jammy).not.toContain("t64");
  expect(browserAptCommand('ID=debian\nVERSION_ID="12"\n')).not.toContain("t64");
});

test.if(isBrowserPlatformSupported())("já instalado: não baixa e testa a abertura", async () => {
  const executable = await fakeInstalled();
  let downloads = 0;
  let probed = "";
  const status = await ensureBrowser(paths, report, {
    downloadVerified: async () => {
      downloads += 1;
    },
    probe: async (path) => {
      probed = path;
    },
  });
  expect(status).toBe("ready");
  expect(downloads).toBe(0);
  expect(probed).toBe(executable);
});

test.if(isBrowserPlatformSupported())("biblioteca faltando: mostra o apt e não lança", async () => {
  await fakeInstalled();
  const status = await ensureBrowser(paths, report, {
    probe: async () => {
      throw new BrowserUnavailableError(
        "Falta a biblioteca do sistema libnspr4.so para o navegador.",
      );
    },
    aptCommand: async () => "sudo apt install -y libnspr4",
  });
  expect(status).toBe("missing-libraries");
  expect(lines).toContain("  sudo apt install -y libnspr4");
  expect(lines.some((line) => line.includes("funciona sem o navegador"))).toBe(true);
});

test.if(isBrowserPlatformSupported())(
  "download que falha vira aviso, não erro do setup",
  async () => {
    const status = await ensureBrowser(paths, report, {
      downloadVerified: async () => {
        throw new Error("sem rede");
      },
    });
    expect(status).toBe("failed");
    expect(lines.some((line) => line.includes("Navegador não instalado: sem rede"))).toBe(true);
  },
);
