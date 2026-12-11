import type { Key } from "ink";
import { useState } from "react";
import { paletteMatches } from "./command-palette.ts";
import type { CommandInfo } from "./commands.ts";
import type { MenuItem } from "./layout/menu-rows.ts";

type Options = Readonly<{
  text: string;
  /** Tab: completa a entrada com o comando escolhido. */
  complete: (text: string) => void;
  /** Enter: roda o comando escolhido. */
  run: (name: string) => void;
}>;

export type Palette = Readonly<{
  items: readonly MenuItem[];
  selected: number;
  /** `true` quando a tecla era da paleta (a entrada não deve tratá-la). */
  handleKey: (input: string, key: Key) => boolean;
}>;

/** Paleta do "/": ↑/↓ escolhe, Tab completa, Enter roda, Esc fecha (até o texto mudar). */
export function usePalette({ text, complete, run }: Options): Palette {
  const [selection, setSelection] = useState({ text: "", index: 0 });
  const [closedFor, setClosedFor] = useState<string | null>(null);
  const matches: readonly CommandInfo[] = closedFor === text ? [] : (paletteMatches(text) ?? []);
  // A escolha volta ao primeiro item sempre que o texto muda.
  const index = selection.text === text ? Math.min(selection.index, matches.length - 1) : 0;
  const chosen = matches[index];

  function handleKey(_input: string, key: Key): boolean {
    if (!chosen) return false;
    if (key.upArrow || key.downArrow) {
      const step = key.upArrow ? -1 : 1;
      setSelection({ text, index: (index + step + matches.length) % matches.length });
      return true;
    }
    if (key.tab) {
      complete(`${chosen.name} `);
      return true;
    }
    if (key.return && !key.shift && !key.meta) {
      run(chosen.name);
      return true;
    }
    if (key.escape) {
      setClosedFor(text);
      return true;
    }
    return false;
  }

  return {
    items: matches.map((command) => ({ label: command.name, detail: command.description })),
    selected: Math.max(0, index),
    handleKey,
  };
}
