import { z } from "zod";

const serverSchema = z.object({
  command: z.string().min(1),
  args: z.array(z.string()).optional(),
  env: z.record(z.string(), z.string()).optional(),
  cwd: z.string().optional(),
  disabled: z.boolean().optional(),
});
const configSchema = z.object({ mcpServers: z.record(z.string(), serverSchema) });

export type McpServerConfig = Readonly<{
  name: string;
  command: string;
  args: readonly string[];
  env: Readonly<Record<string, string>>;
  cwd?: string;
  disabled: boolean;
}>;

export type McpConfigLoad = Readonly<{ servers: readonly McpServerConfig[]; warning?: string }>;

/** Arquivo ausente vale nenhum servidor; JSON ou formato inválido vira aviso, nunca erro. */
export async function loadMcpConfig(configFile: string): Promise<McpConfigLoad> {
  const file = Bun.file(configFile);
  if (!(await file.exists())) return { servers: [] };
  let json: unknown;
  try {
    json = JSON.parse(await file.text());
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    return { servers: [], warning: `mcp.json ignorado: JSON inválido (${reason}).` };
  }
  const parsed = configSchema.safeParse(json);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join(".") || "(raiz)"}: ${i.message}`);
    return { servers: [], warning: `mcp.json ignorado: ${issues.join("; ")}.` };
  }
  return { servers: Object.entries(parsed.data.mcpServers).map(toServerConfig) };
}

function toServerConfig([name, server]: [string, z.infer<typeof serverSchema>]): McpServerConfig {
  return {
    name,
    command: server.command,
    args: server.args ?? [],
    env: server.env ?? {},
    cwd: server.cwd,
    disabled: server.disabled ?? false,
  };
}
