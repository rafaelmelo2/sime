import type { Database } from "bun:sqlite";
import type { StoredSymbol, SymbolKind } from "./types.ts";

export type SymbolLocation = Readonly<{
  path: string;
  qualifiedName?: string;
  line: number;
}>;

export type CallerRef = Readonly<{
  path: string;
  line: number;
  /** Ausente quando a chamada acontece no nível do arquivo. */
  fromQualifiedName?: string;
}>;

export type CalleeRef = Readonly<{ targetName: string; line: number }>;

type SymbolRow = {
  id: number;
  path: string;
  name: string;
  qualified_name: string;
  kind: SymbolKind;
  start_line: number;
  end_line: number;
};

function escapeLike(text: string): string {
  return text.replace(/[\\%_]/g, (char) => `\\${char}`);
}

function toStoredSymbol(row: SymbolRow): StoredSymbol {
  return {
    id: row.id,
    path: row.path,
    name: row.name,
    qualifiedName: row.qualified_name,
    kind: row.kind,
    startLine: row.start_line,
    endLine: row.end_line,
  };
}

/** Nome exato (sem diferenciar maiúsculas) vem antes de quem só contém o padrão. */
export function findSymbols(database: Database, pattern: string, limit: number): StoredSymbol[] {
  if (pattern.trim() === "") return [];
  const rows = database
    .query(
      `SELECT * FROM symbols
       WHERE lower(name) = lower(?1) OR name LIKE ?2 ESCAPE '\\'
       ORDER BY (lower(name) = lower(?1)) DESC, length(name), path, start_line
       LIMIT ?3`,
    )
    .all(pattern, `%${escapeLike(pattern)}%`, limit) as SymbolRow[];
  return rows.map(toStoredSymbol);
}

/** Chunk de símbolo com o mesmo título; na falta, o chunk do arquivo que contém a linha. */
export function getSymbolChunkId(database: Database, location: SymbolLocation): number | undefined {
  if (location.qualifiedName !== undefined) {
    const byTitle = database
      .query("SELECT id FROM chunks WHERE path = ? AND title = ? ORDER BY start_line LIMIT 1")
      .get(location.path, location.qualifiedName) as { id: number } | null;
    if (byTitle) return byTitle.id;
  }
  const byLine = database
    .query(
      `SELECT id FROM chunks WHERE path = ? AND start_line <= ? AND end_line >= ?
       ORDER BY (end_line - start_line) LIMIT 1`,
    )
    .get(location.path, location.line, location.line) as { id: number } | null;
  return byLine?.id;
}

export function findCallers(database: Database, name: string, limit: number): CallerRef[] {
  const rows = database
    .query(
      `SELECT path, line, from_qualified_name FROM edges
       WHERE kind = 'calls' AND target_name = ? ORDER BY path, line LIMIT ?`,
    )
    .all(name, limit) as { path: string; line: number; from_qualified_name: string | null }[];
  return rows.map((row) => ({
    path: row.path,
    line: row.line,
    ...(row.from_qualified_name === null ? {} : { fromQualifiedName: row.from_qualified_name }),
  }));
}

export function findCallees(database: Database, path: string, qualifiedName: string): CalleeRef[] {
  const rows = database
    .query(
      `SELECT target_name, line FROM edges
       WHERE kind = 'calls' AND path = ? AND from_qualified_name = ? ORDER BY line`,
    )
    .all(path, qualifiedName) as { target_name: string; line: number }[];
  return rows.map((row) => ({ targetName: row.target_name, line: row.line }));
}
