#!/usr/bin/env bun
import { existsSync } from "node:fs";
import packageJson from "../package.json" with { type: "json" };
import { runIndexCommand } from "./app/index-command.ts";
import { smokeTestLocalModel } from "./app/local-runtime.ts";
import { runParallelCommand } from "./app/parallel-command.ts";
import { RELEASE_COMMAND, runServerRelease } from "./app/server-release.ts";
import { startChat } from "./app/start-chat.ts";
import { runBenchCommand } from "./bench/bench-command.ts";
import { configureLaunch } from "./cli/launch.ts";
import { runTerminalSetup } from "./cli/terminal-setup.ts";
import { resolveSimePaths, type SimePaths } from "./config/paths.ts";
import type { SimeConfig } from "./config/schema.ts";
import { loadConfig, loadCredentials } from "./config/store.ts";
import {
  type CatalogEntry,
  openSessionCatalog,
  type SessionCatalog,
  shortSessionId,
} from "./sessions/session-catalog.ts";
import { runDoctor } from "./setup/doctor.ts";
import { runSetup } from "./setup/run-setup.ts";

const EXIT_FAILURE = 1;

const USAGE = `sime ${packageJson.version}

Uso:
  sime                  abre o chat no diretório atual
  sime --resume [id]    retoma uma conversa (id completo ou começo dele); sem id, abre a
                        lista para escolher
  sime terminal-setup   ensina o Windows Terminal a mandar Shift+Enter e Ctrl+Enter
  sime setup [--model <id>] [--strong-model <id>] [--no-browser]
                        configura hardware, runtime, modelos, chave da Anthropic e navegador
  sime doctor           confere a instalação
  sime index [pasta]    indexa a pasta (padrão: diretório atual) sem abrir o chat
  sime parallel <n>     pedidos ao mesmo tempo no modelo local (1 a 4; padrão 1),
                        só aceito se a VRAM e a RAM livres comportam
  sime bench [--strategy single] [--tasks <filtro>] [--repeat N] [--dir bench]
                        roda o benchmark local (sem nuvem) e grava bench/results
  sime --version        mostra a versão`;

function readOption(args: readonly string[], flag: string, example: string): string | undefined {
  const index = args.indexOf(flag);
  if (index === -1) return undefined;
  const value = args[index + 1];
  if (!value) throw new Error(`Opção ${flag} sem valor; esperado um id, ex.: ${flag} ${example}`);
  return value;
}

async function setupCommand(paths: SimePaths, args: readonly string[]): Promise<SimeConfig> {
  const config = await runSetup({
    paths,
    env: process.env,
    options: {
      model: readOption(args, "--model", "qwen3.5-4b"),
      strongModel: readOption(args, "--strong-model", "qwen3.5-9b"),
      noBrowser: args.includes("--no-browser"),
    },
    report: (line) => process.stdout.write(`${line}\n`),
    smokeTest: (candidate) => smokeTestLocalModel(paths, candidate),
  });
  process.stdout.write("Setup concluído. Rode: sime\n");
  return config;
}

async function doctorCommand(paths: SimePaths): Promise<void> {
  const checks = await runDoctor(paths, process.env);
  for (const check of checks)
    process.stdout.write(`${check.ok ? "ok " : "ERRO"}  ${check.name}: ${check.detail}\n`);
  if (checks.some((check) => !check.ok)) process.exitCode = EXIT_FAILURE;
}

async function indexCommand(paths: SimePaths, workspace: string): Promise<void> {
  const config = await loadConfig(paths);
  if (!config) throw new Error("sime ainda não configurado; rode: sime setup");
  await runIndexCommand(paths, config, workspace);
}

type ResumeRequest = Readonly<{ id: string | null }>;

function describeEntry(entry: CatalogEntry): string {
  return `  ${shortSessionId(entry.id)}  ${entry.title}  (${entry.workspace})`;
}

/** Acha a conversa do `--resume <id>` ou explica por que não dá. */
function resolveResume(catalog: SessionCatalog, id: string): CatalogEntry {
  const lookup = catalog.find(id);
  if (lookup.kind === "missing") {
    throw new Error(
      `nenhuma conversa com id começando por "${id}". Rode sime --resume para escolher na lista.`,
    );
  }
  if (lookup.kind === "ambiguous") {
    const options = lookup.matches.map(describeEntry).join("\n");
    throw new Error(`"${id}" serve para mais de uma conversa; use mais caracteres:\n${options}`);
  }
  if (!existsSync(lookup.entry.workspace)) {
    throw new Error(`a pasta da conversa não existe mais: ${lookup.entry.workspace}`);
  }
  return lookup.entry;
}

/** A chave é obrigatória desde a primeira inicialização (decisão do dono): sem ela, roda o setup. */
async function chatCommand(paths: SimePaths, resume: ResumeRequest | null = null): Promise<void> {
  const catalog = openSessionCatalog(paths.sessionsDb);
  try {
    const entry = resume?.id ? resolveResume(catalog, resume.id) : null;
    // A conversa retomada abre na pasta dela, como se o sime tivesse sido aberto lá.
    if (entry) process.chdir(entry.workspace);
    configureLaunch({
      catalog,
      ...(entry ? { resumeId: entry.id } : {}),
      openResumePicker: resume !== null && resume.id === null,
    });
    await openChat(paths);
  } finally {
    catalog.close();
  }
  // Sai já: uma abertura interrompida (Ctrl+C duas vezes enquanto o modelo sobe) ainda pode ter
  // passos em andamento; os servidores ficaram com o processo de saída (ADR 0008).
  process.exit(0);
}

async function openChat(paths: SimePaths): Promise<void> {
  let config = await loadConfig(paths);
  let credentials = await loadCredentials(paths, process.env);
  if (!config || !credentials) {
    process.stdout.write("Primeira execução: vamos configurar o sime.\n");
    config = await setupCommand(paths, []);
    credentials = await loadCredentials(paths, process.env);
  }
  if (!credentials) throw new Error("Chave da Anthropic ausente depois do setup; rode: sime setup");
  await startChat({ paths, config, credentials, workspace: process.cwd() });
}

async function parallelCommand(paths: SimePaths, rawSlots: string | undefined): Promise<void> {
  const config = await loadConfig(paths);
  if (!config) throw new Error("sime ainda não configurado; rode: sime setup");
  process.stdout.write(`${await runParallelCommand(paths, config, rawSlots)}\n`);
}

async function main(args: readonly string[]): Promise<void> {
  const paths = resolveSimePaths();
  const [command] = args;
  if (command === "--version" || command === "-v")
    return void process.stdout.write(`${packageJson.version}\n`);
  if (command === "--help" || command === "-h") return void process.stdout.write(`${USAGE}\n`);
  if (command === "setup") return void (await setupCommand(paths, args.slice(1)));
  if (command === "doctor") return doctorCommand(paths);
  if (command === "index") return indexCommand(paths, args[1] ?? process.cwd());
  if (command === "parallel") return parallelCommand(paths, args[1]);
  if (command === "bench") return runBenchCommand(paths, args.slice(1));
  if (command === "--resume") return chatCommand(paths, { id: args[1]?.trim() || null });
  if (command === "terminal-setup") return runTerminalSetup();
  if (command === RELEASE_COMMAND) return runServerRelease(paths, args.slice(1));
  if (command !== undefined) throw new Error(`Comando desconhecido: "${command}".\n\n${USAGE}`);
  return chatCommand(paths);
}

main(process.argv.slice(2)).catch((error: unknown) => {
  process.stderr.write(`sime: ${error instanceof Error ? error.message : String(error)}\n`);
  process.exit(EXIT_FAILURE);
});
