import { basename } from "node:path";
import type { IndexedFile } from "./knowledge-overview-queries.ts";
import type { KnowledgeStore } from "./knowledge-store.ts";
import { estimateTokens } from "./types.ts";

const TREE_DEPTH = 2;
const CENTRAL_SYMBOL_LIMIT = 30;
const README_PATTERN = /^readme(\.[a-z]+)?\.(md|markdown|mdx)$/i;
const README_MAX_CHARS = 600;

type Section = readonly string[];

function countBy(files: readonly IndexedFile[], keyOf: (file: IndexedFile) => string) {
  const counts = new Map<string, number>();
  for (const file of files) counts.set(keyOf(file), (counts.get(keyOf(file)) ?? 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
}

function formatCounts(entries: readonly (readonly [string, number])[]): string {
  return entries.map(([name, total]) => `${name} ${total}`).join(", ");
}

function summarySection(rootName: string, files: readonly IndexedFile[]): Section {
  const kinds = formatCounts(countBy(files, (file) => file.kind));
  const languages = countBy(
    files.filter((file) => file.language !== undefined),
    (file) => file.language ?? "",
  );
  return [
    `# Projeto ${rootName}`,
    `Arquivos indexados: ${files.length} (${kinds || "nenhum"})`,
    ...(languages.length > 0 ? [`Linguagens: ${formatCounts(languages)}`] : []),
  ];
}

function treeSection(files: readonly IndexedFile[]): Section {
  const counts = new Map<string, number>();
  for (const file of files) {
    const segments = file.path.split("/").slice(0, -1).slice(0, TREE_DEPTH);
    for (let depth = 1; depth <= segments.length; depth += 1) {
      const directory = segments.slice(0, depth).join("/");
      counts.set(directory, (counts.get(directory) ?? 0) + 1);
    }
  }
  if (counts.size === 0) return [];
  const ordered = [...counts.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  return ["", "Pastas (arquivos):", ...ordered.map(([dir, total]) => `${dir}/ ${total}`)];
}

function firstParagraph(text: string): string {
  const paragraphs = text.split(/\n\s*\n/).map((part) => part.trim());
  const prose = paragraphs.find((part) => part !== "" && !part.startsWith("#"));
  return (prose ?? "").replace(/\s+/g, " ").slice(0, README_MAX_CHARS);
}

function readmeSection(store: KnowledgeStore, files: readonly IndexedFile[]): Section {
  const readme = files
    .filter((file) => file.kind === "markdown" && README_PATTERN.test(basename(file.path)))
    .sort((a, b) => a.path.split("/").length - b.path.split("/").length)[0];
  const text = readme ? store.getFirstChunkText(readme.path) : undefined;
  const paragraph = text ? firstParagraph(text) : "";
  return paragraph === "" ? [] : ["", "README:", paragraph];
}

function symbolsSection(store: KnowledgeStore): Section {
  const symbols = store.findCentralSymbols(CENTRAL_SYMBOL_LIMIT);
  if (symbols.length === 0) return [];
  return [
    "",
    "Símbolos centrais (mais chamados):",
    ...symbols.map((s) => `${s.path}: ${s.qualifiedName} (${s.kind})`),
  ];
}

/** Preenche por prioridade; linha que estoura o orçamento encerra a seção e a próxima tenta de novo. */
function fitSections(sections: readonly Section[], budgetTokens: number): string {
  const lines: string[] = [];
  let used = 0;
  for (const section of sections) {
    for (const line of section) {
      const cost = estimateTokens(`${line}\n`);
      if (used + cost > budgetTokens) break;
      lines.push(line);
      used += cost;
    }
  }
  return lines.join("\n");
}

export type ProjectOverviewInput = Readonly<{
  store: KnowledgeStore;
  workspaceRoot: string;
  budgetTokens: number;
}>;

/** Visão determinística, sem LLM, em ordem de prioridade: resumo, README, símbolos, pastas. */
export function buildProjectOverview(input: ProjectOverviewInput): string {
  const { store } = input;
  const files = store.listFiles();
  const sections = [
    summarySection(basename(input.workspaceRoot), files),
    readmeSection(store, files),
    symbolsSection(store),
    treeSection(files),
  ];
  return fitSections(sections, input.budgetTokens);
}
