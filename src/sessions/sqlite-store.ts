import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import type { SimeEvent } from "../events/types.ts";
import type { SessionStore, SessionSummary, StoredEvent } from "./types.ts";

const TITLE_MAX_LENGTH = 60;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  workspace TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  title TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS sessions_workspace_updated ON sessions (workspace, updated_at DESC);
CREATE TABLE IF NOT EXISTS events (
  session_id TEXT NOT NULL REFERENCES sessions (id),
  sequence INTEGER NOT NULL,
  at TEXT NOT NULL,
  type TEXT NOT NULL,
  payload TEXT NOT NULL,
  PRIMARY KEY (session_id, sequence)
);
`;

type SessionRow = {
  id: string;
  workspace: string;
  created_at: string;
  updated_at: string;
  title: string;
};

type EventRow = { sequence: number; at: string; payload: string };

function toSummary(row: SessionRow): SessionSummary {
  return {
    id: row.id,
    workspace: row.workspace,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    title: row.title,
  };
}

function buildTitle(text: string): string {
  const singleLine = text.replace(/\s+/g, " ").trim();
  return singleLine.length > TITLE_MAX_LENGTH
    ? `${singleLine.slice(0, TITLE_MAX_LENGTH - 1)}…`
    : singleLine;
}

function openDatabase(dbPath: string): Database {
  mkdirSync(dirname(dbPath), { recursive: true });
  const database = new Database(dbPath);
  database.run("PRAGMA journal_mode = WAL");
  database.run("PRAGMA foreign_keys = ON");
  database.run(SCHEMA);
  return database;
}

export function createSqliteSessionStore(dbPath: string): SessionStore {
  const database = openDatabase(dbPath);

  const insertSession = database.prepare(
    "INSERT INTO sessions (id, workspace, created_at, updated_at, title) VALUES (?, ?, ?, ?, '')",
  );
  const insertEvent = database.prepare(
    `INSERT INTO events (session_id, sequence, at, type, payload)
     VALUES (?1, (SELECT COALESCE(MAX(sequence), 0) + 1 FROM events WHERE session_id = ?1), ?2, ?3, ?4)`,
  );
  const touchSession = database.prepare(
    "UPDATE sessions SET updated_at = ?2, title = CASE WHEN title = '' AND ?3 <> '' THEN ?3 ELSE title END WHERE id = ?1",
  );
  const selectEvents = database.prepare(
    "SELECT sequence, at, payload FROM events WHERE session_id = ? ORDER BY sequence ASC",
  );
  const selectSessions = database.prepare(
    "SELECT id, workspace, created_at, updated_at, title FROM sessions WHERE workspace = ? ORDER BY updated_at DESC LIMIT ?",
  );
  const selectSession = database.prepare(
    "SELECT id, workspace, created_at, updated_at, title FROM sessions WHERE id = ?",
  );

  function createSession(workspace: string): SessionSummary {
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    insertSession.run(id, workspace, now, now);
    return toSummary(selectSession.get(id) as SessionRow);
  }

  const appendInTransaction = database.transaction((sessionId: string, event: SimeEvent) => {
    const now = new Date().toISOString();
    const title = event.type === "user.message" ? buildTitle(event.text) : "";
    insertEvent.run(sessionId, now, event.type, JSON.stringify(event));
    touchSession.run(sessionId, now, title);
  });

  function append(sessionId: string, event: SimeEvent): void {
    appendInTransaction(sessionId, event);
  }

  function readEvents(sessionId: string): readonly StoredEvent[] {
    const rows = selectEvents.all(sessionId) as EventRow[];
    return rows.map((row) => ({
      sequence: row.sequence,
      at: row.at,
      event: JSON.parse(row.payload) as SimeEvent,
    }));
  }

  function listSessions(workspace: string, limit: number): readonly SessionSummary[] {
    return (selectSessions.all(workspace, limit) as SessionRow[]).map(toSummary);
  }

  return { createSession, append, readEvents, listSessions, close: () => database.close() };
}
