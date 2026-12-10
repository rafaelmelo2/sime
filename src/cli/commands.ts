import type { Harness, ProviderChoice } from "../harness/types.ts";

export type CommandResult = Readonly<{ kind: "reply"; text: string }> | Readonly<{ kind: "exit" }>;

const DEFERRED_PHASES: Readonly<Record<string, number>> = {
  "/context": 2,
  "/memory": 2,
  "/workspace": 2,
  "/compact": 2,
  "/agents": 3,
  "/permissions": 3,
};

const MODEL_CHOICES: Readonly<Record<string, ProviderChoice>> = { local: "local", opus: "remote" };

const HELP_TEXT = [
  "Comandos:",
  "  /help      esta lista",
  "  /new       nova conversa",
  "  /resume    lista as sessões; /resume 2 retoma a 2ª",
  "  /status    sessão, workspace, provedor e modelo",
  "  /model     /model local ou /model opus",
  "  /doctor    diagnóstico (rode `sime doctor` no terminal)",
  "  /setup     reconfigurar (rode `sime setup` no terminal)",
  "  /exit      encerrar",
  "Em breve: /context, /memory, /workspace, /compact, /agents, /permissions",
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
    case "/model":
      return runModel(harness, args[0]);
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
