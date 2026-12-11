import { homedir } from "node:os";
import { join } from "node:path";

/** Variável que permite mover a pasta de dados (testes, instalações portáteis). */
export const SIME_HOME_ENV = "SIME_HOME";

export type SimePaths = Readonly<{
  root: string;
  config: string;
  configFile: string;
  credentialsFile: string;
  setupStateFile: string;
  /** Regras de permissão por workspace; fica em config, fora do alcance das ferramentas. */
  permissionsFile: string;
  /** Servidores MCP do usuário (`mcpServers`, formato usual). */
  mcpFile: string;
  /** Agentes do usuário (`*.md`), que sobrescrevem os embutidos pelo id. */
  agents: string;
  models: string;
  runtime: string;
  sessions: string;
  sessionsDb: string;
  cache: string;
  downloads: string;
  /** Estado salvo do slot do llama-server por conversa e prefixos aquecidos (ADR 0009). */
  promptCache: string;
  logs: string;
  /** Índices do Context Engine, um banco por workspace. */
  knowledge: string;
  memory: string;
  memoryDb: string;
  /** Estado das instâncias em execução: servidores compartilhados, travas, leases e fila (ADR 0008). */
  run: string;
}>;

/** Resolve o layout de ~/.sime (SPEC §17). Nada fixo no código: a raiz vem do ambiente. */
export function resolveSimePaths(env: Record<string, string | undefined> = process.env): SimePaths {
  const root = env[SIME_HOME_ENV] ?? join(homedir(), ".sime");
  const config = join(root, "config");
  const cache = join(root, "cache");
  const sessions = join(root, "sessions");
  return {
    root,
    config,
    configFile: join(config, "config.json"),
    credentialsFile: join(config, "credentials.json"),
    setupStateFile: join(config, "setup-state.json"),
    permissionsFile: join(config, "permissions.json"),
    mcpFile: join(config, "mcp.json"),
    agents: join(root, "agents"),
    models: join(root, "models"),
    runtime: join(root, "runtime"),
    sessions,
    sessionsDb: join(sessions, "sessions.db"),
    cache,
    downloads: join(cache, "downloads"),
    promptCache: join(cache, "prompt"),
    logs: join(root, "logs"),
    knowledge: join(root, "knowledge"),
    memory: join(root, "memory"),
    memoryDb: join(root, "memory", "memory.db"),
    run: join(root, "run"),
  };
}
