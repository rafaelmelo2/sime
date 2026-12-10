import { join } from "node:path";
import pkg from "../../package.json" with { type: "json" };
import type { RegisteredTool } from "../tools/registry.ts";
import { createMcpClient, type McpClient } from "./mcp-client.ts";
import { loadMcpConfig, type McpServerConfig } from "./mcp-config.ts";
import { adaptMcpTool } from "./tool-adapter.ts";

export const HANDSHAKE_TIMEOUT_MS = 20_000;

export type McpServerStatus = Readonly<{
  name: string;
  state: "ok" | "failed" | "disabled" | "down";
  /** Motivo da falha ou da queda. */
  reason?: string;
  toolNames: readonly string[];
}>;

export type McpRuntime = Readonly<{
  tools: () => RegisteredTool[];
  servers: () => McpServerStatus[];
  stop: () => Promise<void>;
}>;

export type McpRuntimeOptions = Readonly<{
  configFile: string;
  logsDir: string;
  onWarning: (message: string) => void;
}>;

type Started = Readonly<{
  status: McpServerStatus;
  tools: RegisteredTool[];
  client?: McpClient;
}>;

function withTimeout<T>(promise: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error(`${what} excedeu ${ms} ms.`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

function failed(name: string, error: unknown): Started {
  const reason = error instanceof Error ? error.message : String(error);
  return { status: { name, state: "failed", reason, toolNames: [] }, tools: [] };
}

async function startServer(server: McpServerConfig, logsDir: string): Promise<Started> {
  if (server.disabled)
    return { status: { name: server.name, state: "disabled", toolNames: [] }, tools: [] };
  let client: McpClient | undefined;
  try {
    client = createMcpClient({
      command: server.command,
      args: server.args,
      // Valores de env nunca vão para log: podem ser segredos.
      env: { ...process.env, ...server.env },
      cwd: server.cwd,
      stderrFile: join(logsDir, `mcp-${server.name.replace(/[^a-zA-Z0-9_-]/g, "_")}.log`),
      clientVersion: pkg.version,
    });
    const started = client;
    const infos = await withTimeout(
      started.initialize().then(() => started.listTools()),
      HANDSHAKE_TIMEOUT_MS,
      "Handshake MCP",
    );
    const tools = infos.map((tool) => adaptMcpTool({ server: server.name, client: started, tool }));
    return {
      status: { name: server.name, state: "ok", toolNames: tools.map((t) => t.name) },
      tools,
      client,
    };
  } catch (error) {
    await client?.close();
    return failed(server.name, error);
  }
}

function dedupeTools(tools: readonly RegisteredTool[], onWarning: (m: string) => void) {
  const seen = new Set<string>();
  return tools.filter((tool) => {
    if (!seen.has(tool.name)) return seen.add(tool.name);
    onWarning(`Ferramenta MCP duplicada ignorada: ${tool.name}.`);
    return false;
  });
}

export async function startMcpRuntime(options: McpRuntimeOptions): Promise<McpRuntime> {
  const config = await loadMcpConfig(options.configFile);
  if (config.warning) options.onWarning(config.warning);
  const results = await Promise.all(config.servers.map((s) => startServer(s, options.logsDir)));
  for (const result of results) {
    if (result.status.state === "failed") {
      options.onWarning(`Servidor MCP "${result.status.name}" falhou: ${result.status.reason}`);
    }
  }
  const tools = dedupeTools(
    results.flatMap((r) => r.tools),
    options.onWarning,
  );
  return {
    tools: () => tools,
    servers: () => results.map(currentStatus),
    stop: async () => {
      await Promise.all(results.map((r) => r.client?.close()));
    },
  };
}

function currentStatus(result: Started): McpServerStatus {
  if (result.status.state !== "ok" || !result.client || result.client.isAlive()) {
    return result.status;
  }
  return { ...result.status, state: "down", reason: result.client.deathReason() };
}
