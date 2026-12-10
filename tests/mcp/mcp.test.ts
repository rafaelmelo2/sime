import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createMcpClient, type McpClient } from "../../src/mcp/mcp-client.ts";
import { startMcpRuntime } from "../../src/mcp/mcp-runtime.ts";
import { buildMcpToolName, riskOfMcpTool } from "../../src/mcp/tool-adapter.ts";
import { createToolRegistry } from "../../src/tools/registry.ts";
import { makeContext } from "../helpers.ts";

const FAKE = join(import.meta.dir, "fixtures", "fake-server.ts");
const dir = mkdtempSync(join(tmpdir(), "sime-mcp-"));
const clients: McpClient[] = [];

function newClient(env: Record<string, string> = {}, requestTimeoutMs?: number): McpClient {
  const client = createMcpClient({
    command: process.execPath,
    args: [FAKE],
    env: { ...process.env, ...env },
    stderrFile: join(dir, "stderr.log"),
    clientVersion: "test",
    requestTimeoutMs,
  });
  clients.push(client);
  return client;
}

afterEach(async () => {
  await Promise.all(clients.splice(0).map((client) => client.close()));
});

function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

describe("cliente MCP", () => {
  test("handshake, lista paginada e ignora lixo e request do servidor", async () => {
    const client = newClient();
    await client.initialize();
    const tools = await client.listTools();
    expect(tools.map((tool) => tool.name)).toEqual(["echo", "fail", "slow", "structured"]);
  });

  test("recusa versão de protocolo desconhecida", async () => {
    const client = newClient({ FAKE_PROTOCOL: "1999-01-01" });
    await expect(client.initialize()).rejects.toThrow("não suportada");
  });

  test("timeout por request sem retry", async () => {
    const client = newClient({}, 150);
    await client.initialize();
    await expect(client.callTool("slow", {})).rejects.toThrow("excedeu");
  });

  test("cancelamento envia notifications/cancelled", async () => {
    const client = newClient();
    await client.initialize();
    const controller = new AbortController();
    const call = client.callTool("slow", {}, controller.signal);
    setTimeout(() => controller.abort(), 50);
    await expect(call).rejects.toThrow("cancelado");
    await Bun.sleep(150);
    expect(readFileSync(join(dir, "stderr.log"), "utf8")).toContain("cancelado");
  });
});

describe("adaptador", () => {
  test("nome saneado e limitado a 64", () => {
    expect(buildMcpToolName("meu srv", "a.b/c")).toBe("mcp__meu_srv__a_b_c");
    expect(buildMcpToolName("s", "x".repeat(100))).toHaveLength(64);
  });

  test("só readOnlyHint true vira read", () => {
    const base = { name: "t", inputSchema: {} };
    expect(riskOfMcpTool({ ...base, annotations: { readOnlyHint: true } })).toBe("read");
    expect(riskOfMcpTool({ ...base, annotations: { readOnlyHint: false } })).toBe("execute");
    expect(riskOfMcpTool(base)).toBe("execute");
  });
});

describe("runtime", () => {
  function writeConfig(servers: Record<string, unknown>): string {
    const file = join(dir, `mcp-${Math.random()}.json`);
    writeFileSync(file, JSON.stringify({ mcpServers: servers }));
    return file;
  }

  test("sobe servidores, isola falha e executa ferramentas com envelope", async () => {
    const warnings: string[] = [];
    const runtime = await startMcpRuntime({
      configFile: writeConfig({
        fake: { command: process.execPath, args: [FAKE] },
        quebrado: { command: "/nao/existe" },
        off: { command: "x", disabled: true },
      }),
      logsDir: join(dir, "logs"),
      onWarning: (message) => warnings.push(message),
    });
    const states = Object.fromEntries(runtime.servers().map((s) => [s.name, s.state]));
    expect(states).toEqual({ fake: "ok", quebrado: "failed", off: "disabled" });
    expect(warnings.some((w) => w.includes("quebrado"))).toBe(true);
    const registry = createToolRegistry(runtime.tools());
    const echo = await registry.execute("mcp__fake__echo", { text: "oi" }, makeContext(dir));
    expect(echo.output).toContain('<resultado_mcp servidor="fake">');
    expect(echo.output).toContain("oi");
    expect(echo.output).toContain("[imagem image/png omitida]");
    const fail = await registry.execute("mcp__fake__fail", {}, makeContext(dir));
    expect(fail.ok).toBe(false);
    expect(fail.output).toContain("deu ruim");
    const denied = await registry.execute("mcp__fake__fail", {}, makeContext(dir, false));
    expect(denied.output).toContain("O usuário negou");
    expect(registry.specs().find((s) => s.name === "mcp__fake__echo")?.inputSchema).toMatchObject({
      properties: { text: { type: "string" } },
    });
    await runtime.stop();
  });

  test("config ausente ou inválida não quebra", async () => {
    const warnings: string[] = [];
    const missing = await startMcpRuntime({
      configFile: join(dir, "nada.json"),
      logsDir: dir,
      onWarning: (m) => warnings.push(m),
    });
    expect(missing.servers()).toEqual([]);
    const bad = join(dir, "bad.json");
    writeFileSync(bad, "{nao json");
    const broken = await startMcpRuntime({
      configFile: bad,
      logsDir: dir,
      onWarning: (m) => warnings.push(m),
    });
    expect(broken.tools()).toEqual([]);
    expect(warnings).toHaveLength(1);
  });

  test("stop encerra o processo filho", async () => {
    const pidFile = join(dir, "pid.txt");
    const script = join(dir, "pid-server.ts");
    writeFileSync(
      script,
      `import { writeFileSync } from "node:fs"; writeFileSync(${JSON.stringify(pidFile)}, String(process.pid)); await import(${JSON.stringify(FAKE)});`,
    );
    const runtime = await startMcpRuntime({
      configFile: writeConfig({ pid: { command: process.execPath, args: [script] } }),
      logsDir: dir,
      onWarning: () => {},
    });
    const pid = Number(readFileSync(pidFile, "utf8"));
    expect(isRunning(pid)).toBe(true);
    await runtime.stop();
    expect(isRunning(pid)).toBe(false);
    expect(existsSync(pidFile)).toBe(true);
  });
});
