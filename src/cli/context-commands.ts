import type { ContextReference, IndexStats } from "../context/engine-types.ts";
import type { Harness } from "../harness/types.ts";
import { MemoryKindSchema, type MemoryRecord } from "../memory/types.ts";
import type { CommandResult } from "./commands.ts";

const reply = (text: string): CommandResult => ({ kind: "reply", text });
/** O harness já avisou o motivo por evento `status`. */
const SILENT: CommandResult = { kind: "silent" };

function formatFiles(files: IndexStats["files"]): string {
  const entries = Object.entries(files).map(([kind, count]) => `${kind} ${count}`);
  return entries.length > 0 ? entries.join(", ") : "nenhum";
}

function formatReference(reference: ContextReference): string {
  const where = `${reference.path}:${reference.startLine}-${reference.endLine}`;
  const title = reference.title ? ` (${reference.title})` : "";
  const stale = reference.isStale ? " desatualizado" : "";
  return `  ${where}${title} [${reference.sources.join("+")}]${stale}`;
}

function formatStats(stats: IndexStats): string[] {
  return [
    `Arquivos: ${formatFiles(stats.files)}`,
    `Trechos: ${stats.chunks} · Símbolos: ${stats.symbols} · Chamadas: ${stats.edges}`,
    `Vetores: ${stats.vectors}${stats.hasVectorSupport ? "" : " (busca vetorial indisponível)"}`,
    `Indexando agora: ${stats.isIndexing ? "sim" : "não"}`,
  ];
}

function formatLastContext(references: readonly ContextReference[] | null): string[] {
  if (references === null) return ["Última mensagem: ainda sem busca de contexto."];
  if (references.length === 0) return ["Última mensagem: nenhum trecho recuperado."];
  return ["Última mensagem, trechos entregues ao modelo:", ...references.map(formatReference)];
}

export function runContext(harness: Harness, args: readonly string[]): CommandResult {
  if (args[0]?.toLowerCase() === "reindex") {
    void harness.reindexWorkspace();
    return reply("Reindexando... o resultado aparece quando terminar.");
  }
  const stats = harness.getContextStats();
  if (!stats) return reply("O Context Engine não está ativo nesta sessão.");
  return reply([...formatStats(stats), ...formatLastContext(harness.getLastContext())].join("\n"));
}

export function runCompact(harness: Harness): CommandResult {
  harness.compactHistory();
  return SILENT;
}

function formatMemory(record: MemoryRecord): string {
  return `  #${record.id} ${record.scope}/${record.kind}/${record.status}  ${record.text}`;
}

function parseId(argument: string | undefined): number | null {
  const id = Number(argument);
  return Number.isInteger(id) && id > 0 ? id : null;
}

const MEMORY_USAGE = [
  "Uso:",
  "  /memory                  lista",
  "  /memory add <texto>      guarda uma memória confirmada",
  "  /memory confirm <id>     confirma uma memória inferida",
  "  /memory edit <id> <texto>",
  "  /memory forget <id>",
].join("\n");

function listMemories(harness: Harness): CommandResult {
  const memories = harness.listMemories();
  if (memories.length === 0) return reply("Nenhuma memória guardada.");
  return reply(["Memórias:", ...memories.map(formatMemory)].join("\n"));
}

function addMemory(harness: Harness, text: string): CommandResult {
  if (text === "") return reply(MEMORY_USAGE);
  const record = harness.addMemory(text, MemoryKindSchema.enum.note);
  return record ? reply(`Memória ${record.id} guardada.`) : SILENT;
}

function changeMemory(harness: Harness, sub: string, id: number, text: string): CommandResult {
  if (sub === "confirm") {
    return harness.setMemoryStatus(id, "confirmed") ? reply(`Memória ${id} confirmada.`) : SILENT;
  }
  if (sub === "forget")
    return harness.forgetMemory(id) ? reply(`Memória ${id} esquecida.`) : SILENT;
  if (text === "") return reply(MEMORY_USAGE);
  return harness.editMemory(id, text) ? reply(`Memória ${id} atualizada.`) : SILENT;
}

const MEMORY_SUBCOMMANDS: ReadonlySet<string> = new Set(["confirm", "forget", "edit"]);

export function runMemory(harness: Harness, args: readonly string[]): CommandResult {
  const [sub, ...rest] = args;
  if (sub === undefined) return listMemories(harness);
  const command = sub.toLowerCase();
  if (command === "add") return addMemory(harness, rest.join(" "));
  const id = parseId(rest[0]);
  if (!MEMORY_SUBCOMMANDS.has(command) || id === null) return reply(MEMORY_USAGE);
  return changeMemory(harness, command, id, rest.slice(1).join(" "));
}
