import { Database } from "bun:sqlite";
import { existsSync } from "node:fs";

/** Conversa para a tela de escolha do /resume e do `sime --resume`. */
export type CatalogEntry = Readonly<{
  id: string;
  workspace: string;
  updatedAt: string;
  /** Primeira mensagem do usuário, cortada (vazia se não houve mensagem). */
  title: string;
  messageCount: number;
}>;

export type ResumeLookup =
  | Readonly<{ kind: "found"; entry: CatalogEntry }>
  | Readonly<{ kind: "missing" }>
  | Readonly<{ kind: "ambiguous"; matches: readonly CatalogEntry[] }>;

/** Leitura das conversas de todas as pastas; o registro (SessionStore) continua o dono da escrita. */
export type SessionCatalog = Readonly<{
  /** `workspace` nulo = todas as pastas. Só conversas com pelo menos uma mensagem. */
  list: (workspace: string | null, limit: number) => readonly CatalogEntry[];
  /** Id completo ou começo único dele. */
  find: (idOrPrefix: string) => ResumeLookup;
  close: () => void;
}>;

type Row = {
  id: string;
  workspace: string;
  updated_at: string;
  title: string;
  message_count: number;
};

const SELECT = `
  SELECT s.id, s.workspace, s.updated_at, s.title,
    (SELECT COUNT(*) FROM events e WHERE e.session_id = s.id AND e.type = 'user.message')
      AS message_count
  FROM sessions s`;

function toEntry(row: Row): CatalogEntry {
  return {
    id: row.id,
    workspace: row.workspace,
    updatedAt: row.updated_at,
    title: row.title,
    messageCount: row.message_count,
  };
}

/** Sem banco ainda (nenhuma conversa feita), o catálogo é vazio. */
export function openSessionCatalog(dbPath: string): SessionCatalog {
  if (!existsSync(dbPath)) {
    return { list: () => [], find: () => ({ kind: "missing" }), close: () => {} };
  }
  const database = new Database(dbPath, { readonly: true });
  const byWorkspace = database.prepare(
    `${SELECT} WHERE s.workspace = ?1 AND s.title <> '' ORDER BY s.updated_at DESC LIMIT ?2`,
  );
  const everywhere = database.prepare(
    `${SELECT} WHERE s.title <> '' ORDER BY s.updated_at DESC LIMIT ?1`,
  );
  const byPrefix = database.prepare(
    `${SELECT} WHERE s.id >= ?1 AND s.id < ?1 || '~' ORDER BY s.updated_at DESC LIMIT 6`,
  );
  return {
    list: (workspace, limit) =>
      (workspace === null
        ? (everywhere.all(limit) as Row[])
        : (byWorkspace.all(workspace, limit) as Row[])
      ).map(toEntry),
    find: (idOrPrefix) => {
      const prefix = idOrPrefix.trim().toLowerCase();
      if (prefix === "") return { kind: "missing" };
      const matches = (byPrefix.all(prefix) as Row[]).map(toEntry);
      const [first] = matches;
      if (!first) return { kind: "missing" };
      const exact = matches.find((entry) => entry.id === prefix);
      if (exact) return { kind: "found", entry: exact };
      return matches.length === 1
        ? { kind: "found", entry: first }
        : { kind: "ambiguous", matches };
    },
    close: () => database.close(),
  };
}

/** Id curto para mostrar e digitar; o `find` aceita qualquer começo único. */
export function shortSessionId(id: string): string {
  return id.slice(0, 8);
}
