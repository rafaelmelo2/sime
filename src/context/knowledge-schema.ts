import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";

const SCHEMA = `
CREATE TABLE IF NOT EXISTS files (
  path TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  language TEXT,
  size_bytes INTEGER NOT NULL,
  mtime_ms REAL NOT NULL,
  hash TEXT NOT NULL,
  indexed_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS chunks (
  id INTEGER PRIMARY KEY,
  path TEXT NOT NULL,
  kind TEXT NOT NULL,
  title TEXT,
  start_line INTEGER NOT NULL,
  end_line INTEGER NOT NULL,
  page INTEGER,
  text TEXT NOT NULL,
  file_hash TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS chunks_path ON chunks (path);
CREATE VIRTUAL TABLE IF NOT EXISTS chunks_fts USING fts5(
  title, text, terms, tokenize = 'unicode61 remove_diacritics 2'
);
CREATE TABLE IF NOT EXISTS symbols (
  id INTEGER PRIMARY KEY,
  path TEXT NOT NULL,
  name TEXT NOT NULL,
  qualified_name TEXT NOT NULL,
  kind TEXT NOT NULL,
  start_line INTEGER NOT NULL,
  end_line INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS symbols_name ON symbols (name);
CREATE INDEX IF NOT EXISTS symbols_path ON symbols (path);
CREATE TABLE IF NOT EXISTS edges (
  path TEXT NOT NULL,
  kind TEXT NOT NULL,
  from_qualified_name TEXT,
  target_name TEXT NOT NULL,
  line INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS edges_target ON edges (target_name);
CREATE INDEX IF NOT EXISTS edges_from ON edges (path, from_qualified_name);
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
`;

const DIMENSIONS_KEY = "dimensions";

function assertDimensions(database: Database, dimensions: number): void {
  const row = database.query("SELECT value FROM meta WHERE key = ?").get(DIMENSIONS_KEY) as {
    value: string;
  } | null;
  if (!row) {
    database
      .query("INSERT INTO meta (key, value) VALUES (?, ?)")
      .run(DIMENSIONS_KEY, String(dimensions));
    return;
  }
  if (Number(row.value) !== dimensions) {
    throw new Error(
      `Índice de conhecimento criado com ${row.value} dimensões; esperado ${dimensions}. O modelo de embedding mudou: reindexe o workspace`,
    );
  }
}

/**
 * Abre o banco, cria o esquema e, havendo extensão, a tabela de vetores.
 * A dimensão fica gravada porque o vec0 não aceita vetores de outro tamanho.
 */
export function openKnowledgeDatabase(
  dbPath: string,
  dimensions: number,
  vectorExtensionPath: string | undefined,
): Database {
  if (!Number.isInteger(dimensions) || dimensions <= 0) {
    throw new Error(
      `Dimensão de embedding inválida: recebido ${dimensions}; esperado inteiro positivo`,
    );
  }
  mkdirSync(dirname(dbPath), { recursive: true });
  const database = new Database(dbPath);
  try {
    database.exec("PRAGMA journal_mode = WAL");
    database.exec(SCHEMA);
    assertDimensions(database, dimensions);
    if (vectorExtensionPath) {
      database.loadExtension(vectorExtensionPath);
      database.exec(
        `CREATE VIRTUAL TABLE IF NOT EXISTS chunk_vectors USING vec0(embedding float[${dimensions}] distance_metric=cosine)`,
      );
    }
  } catch (error) {
    database.close();
    throw error;
  }
  return database;
}
