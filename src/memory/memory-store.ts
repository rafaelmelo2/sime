import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { buildFtsQuery, extractIdentifierTerms } from "../context/identifier-split.ts";
import {
  type MemoryRecord,
  type MemoryStatus,
  MemoryStatusSchema,
  type MemoryStore,
  NewMemorySchema,
} from "./types.ts";

const SCHEMA = `
CREATE TABLE IF NOT EXISTS memories (
  id INTEGER PRIMARY KEY,
  scope TEXT NOT NULL,
  workspace TEXT,
  kind TEXT NOT NULL,
  status TEXT NOT NULL,
  text TEXT NOT NULL,
  source TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS memories_workspace ON memories (workspace, status);
CREATE VIRTUAL TABLE IF NOT EXISTS memories_fts USING fts5(
  text, terms, tokenize = 'unicode61 remove_diacritics 2'
);
`;

/** Global e do workspace atual; memória desatualizada só entra quando pedida. */
const VISIBLE_FILTER = `(m.scope = 'global' OR m.workspace = ?) AND (? = 1 OR m.status != 'stale')`;

type MemoryRow = {
  id: number;
  scope: MemoryRecord["scope"];
  workspace: string | null;
  kind: MemoryRecord["kind"];
  status: MemoryStatus;
  text: string;
  source: string | null;
  created_at: string;
  updated_at: string;
};

function toRecord(row: MemoryRow): MemoryRecord {
  return {
    id: row.id,
    scope: row.scope,
    workspace: row.workspace,
    kind: row.kind,
    status: row.status,
    text: row.text,
    source: row.source,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function indexText(database: Database, id: number, text: string): void {
  database.query("DELETE FROM memories_fts WHERE rowid = ?").run(id);
  database
    .query("INSERT INTO memories_fts (rowid, text, terms) VALUES (?, ?, ?)")
    .run(id, text, extractIdentifierTerms(text).join(" "));
}

export function openMemoryStore(dbPath: string): MemoryStore {
  mkdirSync(dirname(dbPath), { recursive: true });
  const database = new Database(dbPath);
  database.exec("PRAGMA journal_mode = WAL");
  database.exec(SCHEMA);

  const getRow = (id: number): MemoryRow => {
    const row = database
      .query("SELECT * FROM memories m WHERE m.id = ?")
      .get(id) as MemoryRow | null;
    if (!row) throw new Error(`Memória ${id} não encontrada; esperado um id existente`);
    return row;
  };
  const touch = (id: number, column: "status" | "text", value: string): MemoryRecord => {
    getRow(id);
    database
      .query(`UPDATE memories SET ${column} = ?, updated_at = ? WHERE id = ?`)
      .run(value, new Date().toISOString(), id);
    return toRecord(getRow(id));
  };

  return {
    add(input) {
      const memory = NewMemorySchema.parse(input);
      const now = new Date().toISOString();
      const insert = database.transaction(() => {
        database
          .query(
            `INSERT INTO memories (scope, workspace, kind, status, text, source, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .run(
            memory.scope,
            memory.workspace,
            memory.kind,
            memory.status,
            memory.text,
            memory.source,
            now,
            now,
          );
        const id = (database.query("SELECT last_insert_rowid() AS id").get() as { id: number }).id;
        indexText(database, id, memory.text);
        return id;
      });
      return toRecord(getRow(insert()));
    },
    search(query, options) {
      const ftsQuery = buildFtsQuery(query);
      if (ftsQuery === "") return [];
      const rows = database
        .query(
          `SELECT m.* FROM memories_fts f JOIN memories m ON m.id = f.rowid
           WHERE memories_fts MATCH ? AND ${VISIBLE_FILTER}
           ORDER BY bm25(memories_fts, 1, 2) LIMIT ?`,
        )
        .all(ftsQuery, options.workspace, 0, options.limit) as MemoryRow[];
      return rows.map(toRecord);
    },
    list(options) {
      const rows = database
        .query(`SELECT m.* FROM memories m WHERE ${VISIBLE_FILTER} ORDER BY m.id`)
        .all(options.workspace, options.includeStale ? 1 : 0) as MemoryRow[];
      return rows.map(toRecord);
    },
    updateStatus: (id, status) => touch(id, "status", MemoryStatusSchema.parse(status)),
    updateText(id, text) {
      const trimmed = text.trim();
      if (trimmed === "")
        throw new Error(`Texto vazio para a memória ${id}; esperado um texto não vazio`);
      const record = touch(id, "text", trimmed);
      indexText(database, id, trimmed);
      return record;
    },
    remove(id) {
      getRow(id);
      database.query("DELETE FROM memories WHERE id = ?").run(id);
      database.query("DELETE FROM memories_fts WHERE rowid = ?").run(id);
    },
    listForPrompt(workspace, limit) {
      const rows = database
        .query(
          `SELECT m.* FROM memories m
           WHERE (m.scope = 'global' OR m.workspace = ?) AND m.status = 'confirmed'
           ORDER BY (m.kind IN ('preference', 'decision')) DESC, m.updated_at DESC, m.id DESC
           LIMIT ?`,
        )
        .all(workspace, limit) as MemoryRow[];
      return rows.map(toRecord);
    },
    close: () => database.close(),
  };
}
