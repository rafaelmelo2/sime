import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { BUILTIN_AGENT_SOURCES } from "./builtin.ts";
import {
  type AgentCatalog,
  type AgentDefinition,
  AgentFrontmatterSchema,
  type AgentSource,
} from "./types.ts";

const FRONTMATTER_PATTERN = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/;

export type LoadAgentCatalogOptions = Readonly<{
  /** Pasta de agentes do usuário (`~/.sime/agents`); pode não existir. */
  userAgentsDir: string;
  knownTools: readonly string[];
}>;

/** Lê um arquivo de agente. Lança com o motivo; quem chama decide se é aviso ou bug. */
const MCP_TOOL_PREFIX = "mcp__";

export function parseAgentFile(
  text: string,
  source: AgentSource,
  knownTools: readonly string[],
): AgentDefinition {
  const match = FRONTMATTER_PATTERN.exec(text);
  if (!match) throw new Error("falta o frontmatter YAML entre linhas '---'");
  const parsed = AgentFrontmatterSchema.safeParse(Bun.YAML.parse(match[1] ?? ""));
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join(".") || "(raiz)"}: ${i.message}`);
    throw new Error(`frontmatter inválido: ${issues.join("; ")}`);
  }
  const systemPrompt = (match[2] ?? "").trim();
  if (!systemPrompt) throw new Error("o corpo (prompt do sistema) está vazio");
  // Ferramenta MCP depende do servidor ter subido: ausente, o agente roda sem ela (o /mcp mostra o motivo).
  const tools = parsed.data.tools.filter(
    (tool) => knownTools.includes(tool) || !tool.startsWith(MCP_TOOL_PREFIX),
  );
  const unknown = tools.filter((tool) => !knownTools.includes(tool));
  if (unknown.length > 0)
    throw new Error(
      `ferramenta desconhecida em tools: ${unknown.join(", ")} (disponíveis: ${knownTools.join(", ")})`,
    );
  return { ...parsed.data, tools, systemPrompt, source };
}

function loadBuiltins(knownTools: readonly string[]): AgentDefinition[] {
  return BUILTIN_AGENT_SOURCES.map(({ file, text }) => {
    try {
      return parseAgentFile(text, "builtin", knownTools);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      throw new Error(`Agente embutido ${file} inválido: ${reason}`);
    }
  });
}

async function listUserFiles(directory: string): Promise<string[]> {
  try {
    const names = await readdir(directory);
    return names.filter((name) => name.endsWith(".md")).sort();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw new Error(`Não consegui listar ${directory}: ${(error as Error).message}`);
  }
}

async function loadUserAgents(
  options: LoadAgentCatalogOptions,
): Promise<{ agents: AgentDefinition[]; warnings: string[] }> {
  const agents: AgentDefinition[] = [];
  const warnings: string[] = [];
  for (const name of await listUserFiles(options.userAgentsDir)) {
    const path = join(options.userAgentsDir, name);
    try {
      agents.push(parseAgentFile(await Bun.file(path).text(), "user", options.knownTools));
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      warnings.push(`Agente ignorado (${path}): ${reason}`);
    }
  }
  return { agents, warnings };
}

export async function loadAgentCatalog(options: LoadAgentCatalogOptions): Promise<AgentCatalog> {
  const byId = new Map<string, AgentDefinition>();
  for (const agent of loadBuiltins(options.knownTools)) byId.set(agent.id, agent);
  const user = await loadUserAgents(options);
  for (const agent of user.agents) byId.set(agent.id, agent);
  return {
    list: () => [...byId.values()],
    get: (id) => byId.get(id),
    warnings: user.warnings,
  };
}

/** Lista `- id: descrição` para o prompt do orquestrador. */
export function describeAgentsForPrompt(catalog: AgentCatalog): string {
  return catalog
    .list()
    .map((agent) => `- ${agent.id}: ${agent.description}`)
    .join("\n");
}

/** Agente que monta o dossiê do `gather_context` (ADR 0011); não entra na lista de delegação. */
export const CONTEXT_AGENT_ID = "contextualizer";

/** Catálogo sem os agentes internos: o que o orquestrador e o planner podem escolher. */
export function delegableCatalog(catalog: AgentCatalog): AgentCatalog {
  const visible = catalog.list().filter((agent) => agent.id !== CONTEXT_AGENT_ID);
  return {
    list: () => visible,
    get: (id) => (id === CONTEXT_AGENT_ID ? undefined : catalog.get(id)),
    warnings: catalog.warnings,
  };
}
