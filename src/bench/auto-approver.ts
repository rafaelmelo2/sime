import { isAbsolute, relative } from "node:path";
import type { ToolRisk } from "../tools/types.ts";

/** Nome da permissão que a escalada para o Opus pede (cloud-gate). */
const CLOUD_TOOL = "cloud";
const COMMAND_PREFIX = "Executar: ";

/** Binários de sistema que um comando pode chamar pelo caminho absoluto (só leitura). */
const SYSTEM_BIN_PREFIXES = ["/usr/bin/", "/bin/", "/usr/local/bin/"] as const;
const ALLOWED_ABSOLUTE = new Set(["/dev/null"]);

/**
 * Comandos que saem da cópia: rede, instalação, privilégio, processos de fora e `eval`.
 * Filtro conservador para tarefas honestas de um modelo, não uma sandbox: o path guard das
 * ferramentas de arquivo continua valendo, e o benchmark só roda em cópias descartáveis.
 */
const FORBIDDEN_COMMAND =
  /(^|[\s;&|(`])(sudo|su|curl|wget|ssh|scp|rsync|nc|ncat|telnet|pip3?|npm|npx|yarn|pnpm|bunx|apt|apt-get|dd|mkfs|shutdown|reboot|kill|pkill|killall|eval|bun\s+(add|install|i|x|link|publish)|git\s+(push|clone|fetch|pull|remote)|uv\s+(add|pip|sync))(?=$|[\s;&|)`])/;
const PARENT_SEGMENT = /(^|[\s/'"=<>])\.\.(?=$|[\s/'"<>;&|])/;
const HOME_REFERENCE = /(^|[\s='"<>])~|\$\{?HOME\b/;
const ABSOLUTE_PATH = /(?:^|[\s='"(<>|;&:])(\/[^\s'"`;&|<>)]*)/g;

export type ApprovalVerdict = Readonly<{
  approve: boolean;
  reason: string;
  /** Pedido de envio à nuvem: o benchmark falha. */
  isRemote: boolean;
}>;

export type ApprovalQuery = Readonly<{
  tool: string;
  summary: string;
  /** Risco declarado da ferramenta; ausente = ferramenta que o benchmark não conhece. */
  risk: ToolRisk | undefined;
  workspace: string;
}>;

function isInside(workspace: string, path: string): boolean {
  const distance = relative(workspace, path);
  return distance === "" || (!distance.startsWith("..") && !isAbsolute(distance));
}

/** Motivo pelo qual o comando sai da cópia; nulo se fica dentro dela. */
export function commandEscapeReason(command: string, workspace: string): string | null {
  const forbidden = FORBIDDEN_COMMAND.exec(command);
  if (forbidden) return `comando proibido no benchmark: ${forbidden[2]}`;
  if (PARENT_SEGMENT.test(command)) return "usa '..' (pode sair da cópia)";
  if (HOME_REFERENCE.test(command)) return "referencia a pasta pessoal";
  for (const match of command.matchAll(ABSOLUTE_PATH)) {
    const path = match[1] ?? "";
    if (ALLOWED_ABSOLUTE.has(path) || isInside(workspace, path)) continue;
    if (SYSTEM_BIN_PREFIXES.some((prefix) => path.startsWith(prefix))) continue;
    return `caminho absoluto fora da cópia: ${path}`;
  }
  return null;
}

/**
 * Aprovação automática do benchmark: escrita dentro da cópia (o path guard barra o resto),
 * comando só se não sai da cópia, nuvem e `.env` sempre negados.
 */
export function decideApproval(query: ApprovalQuery): ApprovalVerdict {
  if (query.tool === CLOUD_TOOL)
    return { approve: false, reason: "envio à nuvem desligado no benchmark", isRemote: true };
  if (query.risk === "write")
    return { approve: true, reason: "escrita na cópia (path guard ativo)", isRemote: false };
  if (query.risk === "execute") {
    if (!query.summary.startsWith(COMMAND_PREFIX))
      return { approve: false, reason: "execução sem comando reconhecível", isRemote: false };
    const command = query.summary.slice(COMMAND_PREFIX.length);
    const escapeReason = commandEscapeReason(command, query.workspace);
    return escapeReason
      ? { approve: false, reason: escapeReason, isRemote: false }
      : { approve: true, reason: "comando dentro da cópia", isRemote: false };
  }
  // Leitura só pede aprovação para `.env`; risco desconhecido é ferramenta fora do catálogo.
  return {
    approve: false,
    reason: `aprovação não automática para ${query.tool} (risco ${query.risk ?? "desconhecido"})`,
    isRemote: false,
  };
}
