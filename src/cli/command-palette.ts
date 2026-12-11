import { COMMAND_LIST, type CommandInfo } from "./commands.ts";

/**
 * Comandos que a paleta mostra para o que está na entrada; nulo = paleta fechada.
 * Abre com "/" no começo e fecha no primeiro espaço (aí já são os argumentos).
 */
export function paletteMatches(text: string): readonly CommandInfo[] | null {
  if (!text.startsWith("/") || /\s/.test(text)) return null;
  const typed = text.toLowerCase();
  const byPrefix = COMMAND_LIST.filter((command) => command.name.startsWith(typed));
  if (byPrefix.length > 0) return byPrefix;
  const inside = COMMAND_LIST.filter((command) => command.name.includes(typed.slice(1)));
  return inside.length > 0 ? inside : null;
}
