import type { Database } from "bun:sqlite";
import type { FileKind, StoredSymbol, SymbolKind } from "./types.ts";

export type IndexedFile = Readonly<{ path: string; kind: FileKind; language?: string }>;

export type CentralSymbol = Readonly<{
  path: string;
  name: string;
  qualifiedName: string;
  kind: SymbolKind;
  callerCount: number;
}>;

export function listIndexedFiles(database: Database): IndexedFile[] {
  const rows = database.query("SELECT path, kind, language FROM files ORDER BY path").all() as {
    path: string;
    kind: FileKind;
    language: string | null;
  }[];
  return rows.map((row) => ({
    path: row.path,
    kind: row.kind,
    ...(row.language === null ? {} : { language: row.language }),
  }));
}

/** Testes e fixtures chamam helpers o tempo todo e afogariam o código de produção no ranking. */
const TEST_PATH_FILTER = `s.path NOT LIKE 'tests/%' AND s.path NOT LIKE '%/tests/%'
  AND s.path NOT LIKE '%.test.%' AND s.path NOT LIKE '%.spec.%'`;

/**
 * Ranking por grau de entrada: quantas arestas `calls` apontam para o nome do
 * símbolo. A resolução é por nome (o parser vê um arquivo por vez), então nomes
 * repetidos em arquivos diferentes dividem os chamadores. Recursão não conta.
 */
export function findCentralSymbols(database: Database, limit: number): CentralSymbol[] {
  const rows = database
    .query(
      `SELECT s.path, s.name, s.qualified_name, s.kind, count(*) AS caller_count
       FROM symbols s JOIN edges e ON e.kind = 'calls' AND e.target_name = s.name
       WHERE ${TEST_PATH_FILTER} AND NOT (e.path = s.path AND e.from_qualified_name IS s.qualified_name)
       GROUP BY s.id ORDER BY caller_count DESC, s.path, s.start_line LIMIT ?`,
    )
    .all(limit) as {
    path: string;
    name: string;
    qualified_name: string;
    kind: SymbolKind;
    caller_count: number;
  }[];
  return rows.map((row) => ({
    path: row.path,
    name: row.name,
    qualifiedName: row.qualified_name,
    kind: row.kind,
    callerCount: row.caller_count,
  }));
}

export function getFirstChunkText(database: Database, path: string): string | undefined {
  const row = database
    .query("SELECT text FROM chunks WHERE path = ? ORDER BY start_line, id LIMIT 1")
    .get(path) as { text: string } | null;
  return row?.text;
}

export function findSymbolByQualifiedName(
  database: Database,
  path: string,
  qualifiedName: string,
): StoredSymbol | undefined {
  const row = database
    .query(
      "SELECT * FROM symbols WHERE path = ? AND qualified_name = ? ORDER BY start_line LIMIT 1",
    )
    .get(path, qualifiedName) as {
    id: number;
    path: string;
    name: string;
    qualified_name: string;
    kind: SymbolKind;
    start_line: number;
    end_line: number;
  } | null;
  if (!row) return undefined;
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
