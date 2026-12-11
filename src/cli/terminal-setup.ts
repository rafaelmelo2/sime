import { copyFileSync, existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline/promises";

/**
 * `sime terminal-setup`: ensina o Windows Terminal a mandar sequências próprias para
 * Shift+Enter e Ctrl+Enter, que por padrão chegam como o mesmo \r do Enter.
 * Shift+Enter vira ESC+CR (o Alt+Enter, que o sime trata como nova linha e o bash ignora) e
 * Ctrl+Enter vira CSI 13;5u (protocolo de teclado do kitty, "enviar agora" no sime).
 */
export type KeyBinding = Readonly<{ keys: string; input: string; id: string; label: string }>;

export const SIME_BINDINGS: readonly KeyBinding[] = [
  {
    keys: "shift+enter",
    input: "\u001b\r",
    id: "User.sime.newLine",
    label: "Shift+Enter: nova linha",
  },
  {
    keys: "ctrl+enter",
    input: "\u001b[13;5u",
    id: "User.sime.sendNow",
    label: "Ctrl+Enter: enviar agora",
  },
];

type Json = Record<string, unknown>;

export type SetupPlan = Readonly<{
  settings: Json;
  added: readonly KeyBinding[];
  /** Tecla que já tem um atalho do usuário: não mexemos. */
  taken: readonly string[];
}>;

function list(value: unknown): Json[] {
  return Array.isArray(value)
    ? (value.filter((item) => typeof item === "object" && item) as Json[])
    : [];
}

function keysOf(entry: Json): string[] {
  const keys = entry.keys;
  const all = Array.isArray(keys) ? keys : [keys];
  return all
    .filter((key): key is string => typeof key === "string")
    .map((key) => key.toLowerCase());
}

/** Junta os atalhos no formato novo do WT (ações com `id` + `keybindings`), sem tirar nada. */
export function planBindings(settings: Json): SetupPlan {
  const actions = list(settings.actions);
  const keybindings = list(settings.keybindings);
  const used = new Set([...actions, ...keybindings].flatMap(keysOf));
  const ownIds = new Set(actions.map((action) => action.id));
  const added: KeyBinding[] = [];
  const taken: string[] = [];
  for (const binding of SIME_BINDINGS) {
    if (ownIds.has(binding.id)) continue;
    if (used.has(binding.keys)) {
      taken.push(binding.keys);
      continue;
    }
    added.push(binding);
  }
  const next: Json = {
    ...settings,
    actions: [
      ...actions,
      ...added.map((binding) => ({
        command: { action: "sendInput", input: binding.input },
        id: binding.id,
      })),
    ],
    keybindings: [
      ...keybindings,
      ...added.map((binding) => ({ id: binding.id, keys: binding.keys })),
    ],
  };
  return { settings: next, added, taken };
}

/** settings.json do Windows Terminal (estável e Preview) vistos do WSL. */
export function findTerminalSettings(usersRoot = "/mnt/c/Users"): string[] {
  if (!existsSync(usersRoot)) return [];
  const found: string[] = [];
  for (const user of readdirSync(usersRoot)) {
    const packages = join(usersRoot, user, "AppData/Local/Packages");
    let entries: string[] = [];
    try {
      entries = readdirSync(packages);
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (!entry.startsWith("Microsoft.WindowsTerminal")) continue;
      const file = join(packages, entry, "LocalState/settings.json");
      if (existsSync(file)) found.push(file);
    }
  }
  return found;
}

async function confirm(question: string): Promise<boolean> {
  const reader = createInterface({ input: process.stdin, output: process.stdout });
  const answer = await reader.question(question);
  reader.close();
  return /^s(im)?$/i.test(answer.trim());
}

function say(text: string): void {
  process.stdout.write(`${text}\n`);
}

async function setupFile(file: string): Promise<void> {
  let settings: Json;
  try {
    settings = JSON.parse(readFileSync(file, "utf8")) as Json;
  } catch {
    say(`${file}\n  tem comentários ou não é JSON puro; adicione à mão em "actions":`);
    for (const binding of SIME_BINDINGS) {
      say(
        `  { "command": { "action": "sendInput", "input": ${JSON.stringify(binding.input)} }, "keys": "${binding.keys}" }`,
      );
    }
    return;
  }
  const plan = planBindings(settings);
  for (const keys of plan.taken) say(`  ${keys} já tem um atalho seu; não mexi.`);
  if (plan.added.length === 0)
    return say(`${file}\n  nada a fazer: os atalhos do sime já estão lá.`);
  say(`${file}\n  vai ganhar:`);
  for (const binding of plan.added) say(`    ${binding.label}`);
  if (!(await confirm("  Aplicar? Um backup é feito antes. [s/N] "))) return say("  Nada mudou.");
  const backup = `${file}.bak-sime-${new Date().toISOString().replace(/[:.]/g, "-")}`;
  copyFileSync(file, backup);
  writeFileSync(file, `${JSON.stringify(plan.settings, null, 4)}\n`);
  say(`  Pronto. Backup em ${backup}`);
  say("  O Windows Terminal relê o arquivo sozinho; se não pegar, abra uma aba nova.");
}

export async function runTerminalSetup(): Promise<void> {
  const files = findTerminalSettings();
  if (files.length === 0) {
    say(
      "Não achei o settings.json do Windows Terminal (procurei em /mnt/c/Users/*/AppData/Local/Packages).",
    );
    say("Sem ele, use Alt+Enter ou \\ + Enter para nova linha; Ctrl+Enter fica igual ao Enter.");
    return;
  }
  for (const file of files) await setupFile(file);
}
