import type { Harness, ProviderChoice } from "../harness/types.ts";
import { runAgents, runPermissions } from "./agent-commands.ts";
import { runCompact, runContext, runMemory } from "./context-commands.ts";
import { formatCost, formatUsd, totalCostUsd } from "./cost-format.ts";
import { runMcp } from "./mcp-commands.ts";

/** `silent`: o comando já avisou por evento e não há resposta a mostrar. */
export type CommandResult =
  | Readonly<{ kind: "reply"; text: string }>
  | Readonly<{ kind: "exit" }>
  | Readonly<{ kind: "silent" }>;

const DEFERRED_PHASES: Readonly<Record<string, number>> = {
  "/workspace": 2,
};

const MODEL_CHOICES: Readonly<Record<string, ProviderChoice>> = { local: "local", opus: "remote" };

export type CommandInfo = Readonly<{ name: string; description: string }>;

/** Comandos do chat, na ordem da paleta do "/" e do /help. */
export const COMMAND_LIST: readonly CommandInfo[] = [
  { name: "/help", description: "lista os comandos" },
  { name: "/new", description: "nova conversa" },
  { name: "/resume", description: "escolhe uma conversa para retomar" },
  { name: "/status", description: "sessão, workspace, provedor, modelo e custo" },
  { name: "/cost", description: "tokens por provedor e custo da sessão em US$" },
  { name: "/mcp", description: "servidores MCP e suas ferramentas" },
  { name: "/model", description: "/model local ou /model opus" },
  { name: "/context", description: "índice do projeto e trechos da última mensagem; reindex" },
  { name: "/memory", description: "memórias: add, confirm, edit, forget" },
  { name: "/agents", description: "agentes disponíveis, com modelo e ferramentas" },
  { name: "/permissions", description: "decisão por ferramenta: allow, ask, deny, reset" },
  { name: "/compact", description: "encolhe saídas antigas de ferramenta do histórico" },
  { name: "/doctor", description: "diagnóstico (rode `sime doctor` no terminal)" },
  { name: "/setup", description: "reconfigurar (rode `sime setup` no terminal)" },
  { name: "/exit", description: "encerrar" },
];

const HELP_TEXT = [
  "Comandos:",
  ...COMMAND_LIST.map((command) => `  ${command.name.padEnd(12)} ${command.description}`),
  "Em breve: /workspace",
].join("\n");

function reply(text: string): CommandResult {
  return { kind: "reply", text };
}

export function isCommand(line: string): boolean {
  return line.trimStart().startsWith("/");
}

export function executeCommand(line: string, harness: Harness): CommandResult {
  const [name = "", ...args] = line.trim().split(/\s+/);
  const command = name.toLowerCase();
  const deferredPhase = DEFERRED_PHASES[command];
  if (deferredPhase !== undefined) return reply(`Disponível a partir da Fase ${deferredPhase}.`);
  switch (command) {
    case "/help":
      return reply(HELP_TEXT);
    case "/new":
      harness.newSession();
      return reply("Nova conversa.");
    case "/resume":
      return runResume(harness, args[0]);
    case "/status":
      return reply(formatStatus(harness));
    case "/cost":
      return reply(formatCost(harness));
    case "/mcp":
      return runMcp(harness.getMcpServers());
    case "/model":
      return runModel(harness, args[0]);
    case "/context":
      return runContext(harness, args);
    case "/memory":
      return runMemory(harness, args);
    case "/agents":
      return runAgents(harness);
    case "/permissions":
      return runPermissions(harness, args);
    case "/compact":
      return runCompact(harness);
    case "/doctor":
      return reply("Rode `sime doctor` no terminal.");
    case "/setup":
      return reply("Rode `sime setup` no terminal.");
    case "/exit":
      return { kind: "exit" };
    default:
      return reply(`Comando desconhecido: ${name}. Digite /help para ver a lista.`);
  }
}

function formatStatus(harness: Harness): string {
  const status = harness.getStatus();
  return [
    `Sessão: ${status.sessionId}`,
    `Workspace: ${status.workspace}`,
    `Provedor: ${status.provider}`,
    `Modelo: ${status.modelId}`,
    `Custo da sessão: ${formatUsd(totalCostUsd(harness.getUsageTotals()))}`,
  ].join("\n");
}

function runModel(harness: Harness, choice: string | undefined): CommandResult {
  const provider = choice ? MODEL_CHOICES[choice.toLowerCase()] : undefined;
  if (!provider) return reply("Uso: /model local ou /model opus.");
  harness.selectProvider(provider);
  return reply(`Modelo trocado para ${choice}.`);
}

function runResume(harness: Harness, argument: string | undefined): CommandResult {
  const sessions = harness.listSessions();
  if (argument === undefined) return reply(formatSessionList(sessions));
  const position = Number(argument);
  const target = Number.isInteger(position) ? sessions[position - 1] : undefined;
  if (!target) return reply(`Sessão inválida: ${argument}. Use /resume para ver a lista.`);
  harness.resumeSession(target.id);
  return reply(`Retomando a sessão ${position}.`);
}

function formatSessionList(sessions: ReturnType<Harness["listSessions"]>): string {
  if (sessions.length === 0) return "Nenhuma sessão anterior neste workspace.";
  const rows = sessions.map(
    (session, index) =>
      `  ${index + 1}. ${session.title || "(sem título)"}  ${session.updatedAt.slice(0, 16)}`,
  );
  return ["Sessões (use /resume N):", ...rows].join("\n");
}
