import type { McpServerStatus } from "../mcp/mcp-runtime.ts";
import type { CommandResult } from "./commands.ts";

const STATE_LABELS: Readonly<Record<McpServerStatus["state"], string>> = {
  ok: "ok",
  failed: "falhou",
  down: "caiu",
  disabled: "desativado",
};

function formatServer(server: McpServerStatus): string {
  const reason = server.reason ? `: ${server.reason}` : "";
  const header = `  ${server.name}  ${STATE_LABELS[server.state]}${reason}`;
  if (server.state !== "ok") return header;
  return [
    header,
    `    ${server.toolNames.length} ferramentas: ${server.toolNames.join(", ")}`,
  ].join("\n");
}

/** `/mcp`: servidores configurados em ~/.sime/config/mcp.json, com estado e ferramentas. */
export function runMcp(servers: readonly McpServerStatus[]): CommandResult {
  if (servers.length === 0) {
    return { kind: "reply", text: "Nenhum servidor MCP configurado (~/.sime/config/mcp.json)." };
  }
  return { kind: "reply", text: ["Servidores MCP:", ...servers.map(formatServer)].join("\n") };
}
