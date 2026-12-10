#!/usr/bin/env bun
import packageJson from "../package.json" with { type: "json" };
import { runIndexCommand } from "./app/index-command.ts";
import { smokeTestLocalModel } from "./app/local-runtime.ts";
import { startChat } from "./app/start-chat.ts";
import { resolveSimePaths, type SimePaths } from "./config/paths.ts";
import type { SimeConfig } from "./config/schema.ts";
import { loadConfig, loadCredentials } from "./config/store.ts";
import { runDoctor } from "./setup/doctor.ts";
import { runSetup } from "./setup/run-setup.ts";

const EXIT_FAILURE = 1;

const USAGE = `sime ${packageJson.version}

Uso:
  sime                  abre o chat no diretório atual
  sime setup [--model <id>]  configura hardware, runtime, modelo e chave da Anthropic
  sime doctor           confere a instalação
  sime index [pasta]    indexa a pasta (padrão: diretório atual) sem abrir o chat
  sime --version        mostra a versão`;

function readModelOption(args: readonly string[]): string | undefined {
  const index = args.indexOf("--model");
  if (index === -1) return undefined;
  const value = args[index + 1];
  if (!value) throw new Error("Opção --model sem valor; esperado um id, ex.: --model qwen3.5-4b");
  return value;
}

async function setupCommand(paths: SimePaths, args: readonly string[]): Promise<SimeConfig> {
  const config = await runSetup({
    paths,
    env: process.env,
    options: { model: readModelOption(args) },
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

/** A chave é obrigatória desde a primeira inicialização (decisão do dono): sem ela, roda o setup. */
async function chatCommand(paths: SimePaths): Promise<void> {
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

async function main(args: readonly string[]): Promise<void> {
  const paths = resolveSimePaths();
  const [command] = args;
  if (command === "--version" || command === "-v")
    return void process.stdout.write(`${packageJson.version}\n`);
  if (command === "--help" || command === "-h") return void process.stdout.write(`${USAGE}\n`);
  if (command === "setup") return void (await setupCommand(paths, args.slice(1)));
  if (command === "doctor") return doctorCommand(paths);
  if (command === "index") return indexCommand(paths, args[1] ?? process.cwd());
  if (command !== undefined) throw new Error(`Comando desconhecido: "${command}".\n\n${USAGE}`);
  return chatCommand(paths);
}

main(process.argv.slice(2)).catch((error: unknown) => {
  process.stderr.write(`sime: ${error instanceof Error ? error.message : String(error)}\n`);
  process.exit(EXIT_FAILURE);
});
