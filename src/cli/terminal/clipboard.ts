import { readFileSync } from "node:fs";

/**
 * Cópia para a área de transferência. Primeiro OSC 52 (o terminal copia; o Windows Terminal
 * aceita). No WSL também pelo PowerShell, lendo UTF-8 do stdin: `clip.exe` sozinho lê na
 * página de código do console e estraga acentos.
 */
const BELL = "\x07";
const POWERSHELL_SCRIPT =
  "[Console]::InputEncoding=[Text.Encoding]::UTF8; Set-Clipboard -Value ([Console]::In.ReadToEnd())";

export function osc52(
  text: string,
  env: Readonly<Record<string, string | undefined>> = {},
): string {
  const payload = Buffer.from(text, "utf8").toString("base64");
  const sequence = `\x1b]52;c;${payload}${BELL}`;
  // Dentro do tmux a sequência precisa ir embrulhada para chegar ao terminal de fora.
  if (env.TMUX) return `\x1bPtmux;${sequence.replaceAll("\x1b", "\x1b\x1b")}\x1b\\`;
  return sequence;
}

export function isWsl(
  env: Readonly<Record<string, string | undefined>>,
  readVersion: () => string,
): boolean {
  if (env.WSL_DISTRO_NAME) return true;
  try {
    return /microsoft/i.test(readVersion());
  } catch {
    return false;
  }
}

/** Copia pelo PowerShell do Windows; resolve `false` se ele não existir ou falhar. */
export async function copyWithPowershell(text: string): Promise<boolean> {
  try {
    const child = Bun.spawn(
      ["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", POWERSHELL_SCRIPT],
      {
        stdin: new TextEncoder().encode(text),
        stdout: "ignore",
        stderr: "ignore",
      },
    );
    return (await child.exited) === 0;
  } catch {
    return false;
  }
}

export type ClipboardDeps = Readonly<{
  writeTerminal: (sequence: string) => void;
  env?: Readonly<Record<string, string | undefined>>;
  readVersion?: () => string;
  powershell?: (text: string) => Promise<boolean>;
}>;

/** Copia `text`. O OSC 52 não tem resposta; no WSL o PowerShell garante a cópia. */
export function copyToClipboard(text: string, deps: ClipboardDeps): void {
  const env = deps.env ?? process.env;
  deps.writeTerminal(osc52(text, env));
  if (isWsl(env, deps.readVersion ?? (() => readFileSync("/proc/version", "utf8")))) {
    void (deps.powershell ?? copyWithPowershell)(text);
  }
}
