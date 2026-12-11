import type { Key } from "ink";
import { useState } from "react";
import type { Harness } from "../harness/types.ts";
import type { CatalogEntry, SessionCatalog } from "../sessions/session-catalog.ts";
import { menuRows } from "./layout/menu-rows.ts";
import type { Row } from "./layout/rows.ts";
import { shortenHome } from "./layout/welcome-rows.ts";
import { ACCENT_TEXT_COLOR } from "./theme.ts";

const LIST_LIMIT = 50;
const DATE_FORMAT = new Intl.DateTimeFormat("pt-BR", {
  day: "2-digit",
  month: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
});

type Scope = "here" | "all";
type PickerState = Readonly<{ scope: Scope; index: number; entries: readonly CatalogEntry[] }>;

type Options = Readonly<{
  harness: Harness;
  catalog: SessionCatalog | undefined;
  workspace: string;
  onPick: (entry: CatalogEntry) => void;
}>;

export type ResumePicker = Readonly<{
  isOpen: boolean;
  open: () => void;
  rows: (columns: number, maxRows: number) => Row[];
  handleKey: (input: string, key: Key) => boolean;
}>;

function plural(count: number): string {
  return count === 1 ? "1 mensagem" : `${count} mensagens`;
}

/**
 * Escolha da conversa a retomar: desta pasta ou, com Ctrl+A, de todas. Sem o catálogo
 * (testes, modo antigo) usa a lista do Harness, só desta pasta e sem contagem.
 */
export function useResumePicker({ harness, catalog, workspace, onPick }: Options): ResumePicker {
  const [state, setState] = useState<PickerState | null>(null);

  function load(scope: Scope): readonly CatalogEntry[] {
    if (catalog) return catalog.list(scope === "here" ? workspace : null, LIST_LIMIT);
    return harness
      .listSessions()
      .filter((session) => session.title !== "")
      .map((session) => ({ ...session, messageCount: -1 }));
  }

  function open(): void {
    setState({ scope: "here", index: 0, entries: load("here") });
  }

  function handleKey(input: string, key: Key): boolean {
    if (!state) return false;
    const { entries, index, scope } = state;
    if (key.escape) setState(null);
    else if (key.upArrow || key.downArrow) {
      const step = key.upArrow ? -1 : 1;
      const next = entries.length === 0 ? 0 : (index + step + entries.length) % entries.length;
      setState({ ...state, index: next });
    } else if (key.ctrl && input === "a" && catalog) {
      const nextScope = scope === "here" ? "all" : "here";
      setState({ scope: nextScope, index: 0, entries: load(nextScope) });
    } else if (key.return) {
      const entry = entries[index];
      setState(null);
      if (entry) onPick(entry);
    }
    // Com a escolha aberta, nenhuma tecla vai para a entrada.
    return true;
  }

  function rows(columns: number, maxRows: number): Row[] {
    if (!state) return [];
    const where = state.scope === "here" ? "esta pasta" : "todas as pastas";
    const toggle = catalog
      ? ` · Ctrl+A: ${state.scope === "here" ? "todas as pastas" : "só esta pasta"}`
      : "";
    const header: Row = {
      prefix: [],
      content: [
        { text: `  Retomar conversa · ${where}`, style: { color: ACCENT_TEXT_COLOR, bold: true } },
        { text: `   ↑↓ escolhe · Enter abre · Esc cancela${toggle}`, style: { dim: true } },
      ],
      continues: false,
    };
    if (state.entries.length === 0) {
      const hint = catalog && state.scope === "here" ? " Ctrl+A mostra as de todas as pastas." : "";
      const empty = `  Nenhuma conversa com mensagens em ${where}.${hint}`;
      return [
        header,
        { prefix: [], content: [{ text: empty, style: { dim: true } }], continues: false },
      ];
    }
    const items = state.entries.map((entry) => {
      const count = entry.messageCount >= 0 ? plural(entry.messageCount) : "";
      const folder = state.scope === "all" ? shortenHome(entry.workspace) : "";
      return {
        label: DATE_FORMAT.format(new Date(entry.updatedAt)),
        detail: entry.title,
        note: [count, folder].filter((part) => part !== "").join(" · "),
      };
    });
    return [header, ...menuRows(items, state.index, Math.max(1, maxRows - 1), columns)];
  }

  return { isOpen: state !== null, open, rows, handleKey };
}
