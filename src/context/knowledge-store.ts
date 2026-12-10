import type { Database } from "bun:sqlite";
import { buildFtsQuery, extractIdentifierTerms } from "./identifier-split.ts";
import {
  type CalleeRef,
  type CallerRef,
  findCallees,
  findCallers,
  findSymbols,
  getSymbolChunkId,
  type SymbolLocation,
} from "./knowledge-graph-queries.ts";
import {
  type CentralSymbol,
  findCentralSymbols,
  findSymbolByQualifiedName,
  getFirstChunkText,
  type IndexedFile,
  listIndexedFiles,
} from "./knowledge-overview-queries.ts";
import { openKnowledgeDatabase } from "./knowledge-schema.ts";
import type {
  ChunkKind,
  DiscoveredFile,
  ExtractedFile,
  FileKind,
  StoredChunk,
  StoredSymbol,
} from "./types.ts";

/** Pesos do bm25 por coluna (title, text, terms): o título vale mais que o corpo. */
const BM25_WEIGHTS = "4, 1, 2";

export type FileState = Readonly<{ hash: string; mtimeMs: number; sizeBytes: number }>;
export type FtsMatch = Readonly<{ chunkId: number; rank: number }>;
export type VectorMatch = Readonly<{ chunkId: number; distance: number }>;
export type VectorEntry = Readonly<{ chunkId: number; vector: Float32Array }>;
export type KnowledgeStats = Readonly<{
  filesByKind: Readonly<Record<string, number>>;
  chunks: number;
  symbols: number;
  edges: number;
  vectors: number;
}>;

export type KnowledgeStoreOptions = Readonly<{
  dbPath: string;
  dimensions: number;
  /** Sem extensão, o índice funciona só com FTS e grafo. */
  vectorExtensionPath?: string;
}>;

export type KnowledgeStore = Readonly<{
  getFileStates: () => Map<string, FileState>;
  replaceFile: (file: DiscoveredFile, hash: string, extracted: ExtractedFile) => void;
  /** Atualiza só mtime e tamanho: o conteúdo (hash) não mudou, então não há o que reextrair. */
  touchFile: (path: string, mtimeMs: number, sizeBytes: number) => void;
  removeFiles: (paths: readonly string[]) => void;
  getMeta: (key: string) => string | undefined;
  setMeta: (key: string, value: string) => void;
  listFiles: () => IndexedFile[];
  findCentralSymbols: (limit: number) => CentralSymbol[];
  getFirstChunkText: (path: string) => string | undefined;
  getSymbol: (path: string, qualifiedName: string) => StoredSymbol | undefined;
  searchFts: (query: string, limit: number) => FtsMatch[];
  chunkIdsMissingVectors: (limit: number) => number[];
  getChunkTexts: (ids: readonly number[]) => Map<number, string>;
  saveVectors: (entries: readonly VectorEntry[]) => void;
  searchVectors: (vector: Float32Array, limit: number) => VectorMatch[];
  hasVectorSupport: () => boolean;
  getChunks: (ids: readonly number[]) => StoredChunk[];
  findSymbols: (pattern: string, limit: number) => StoredSymbol[];
  getSymbolChunkId: (location: SymbolLocation) => number | undefined;
  findCallers: (name: string, limit: number) => CallerRef[];
  findCallees: (path: string, qualifiedName: string) => CalleeRef[];
  getStats: () => KnowledgeStats;
  close: () => void;
}>;

type ChunkRow = {
  id: number;
  path: string;
  kind: ChunkKind;
  title: string | null;
  start_line: number;
  end_line: number;
  page: number | null;
  text: string;
  file_hash: string;
  file_kind: FileKind;
};

function toStoredChunk(row: ChunkRow): StoredChunk {
  return {
    id: row.id,
    path: row.path,
    fileKind: row.file_kind,
    fileHash: row.file_hash,
    kind: row.kind,
    startLine: row.start_line,
    endLine: row.end_line,
    text: row.text,
    ...(row.title === null ? {} : { title: row.title }),
    ...(row.page === null ? {} : { page: row.page }),
  };
}

function placeholders(count: number): string {
  return new Array(count).fill("?").join(", ");
}

function toBlob(vector: Float32Array): Uint8Array {
  return new Uint8Array(vector.buffer, vector.byteOffset, vector.byteLength);
}

function deletePaths(database: Database, paths: readonly string[]): void {
  for (const path of paths) {
    const ids = database.query("SELECT id FROM chunks WHERE path = ?").all(path) as {
      id: number;
    }[];
    for (const { id } of ids) deleteChunkIndexes(database, id);
    database.query("DELETE FROM chunks WHERE path = ?").run(path);
    database.query("DELETE FROM symbols WHERE path = ?").run(path);
    database.query("DELETE FROM edges WHERE path = ?").run(path);
    database.query("DELETE FROM files WHERE path = ?").run(path);
  }
}

function deleteChunkIndexes(database: Database, chunkId: number): void {
  database.query("DELETE FROM chunks_fts WHERE rowid = ?").run(chunkId);
  if (hasVectorTable(database)) {
    database.query("DELETE FROM chunk_vectors WHERE rowid = ?").run(BigInt(chunkId));
  }
}

function hasVectorTable(database: Database): boolean {
  const row = database
    .query("SELECT 1 AS present FROM sqlite_master WHERE name = 'chunk_vectors'")
    .get();
  return row !== null;
}

function insertChunks(database: Database, path: string, hash: string, extracted: ExtractedFile) {
  const insertChunk = database.query(
    `INSERT INTO chunks (path, kind, title, start_line, end_line, page, text, file_hash)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const insertFts = database.query(
    "INSERT INTO chunks_fts (rowid, title, text, terms) VALUES (?, ?, ?, ?)",
  );
  for (const chunk of extracted.chunks) {
    const title = chunk.title ?? "";
    insertChunk.run(
      path,
      chunk.kind,
      chunk.title ?? null,
      chunk.startLine,
      chunk.endLine,
      chunk.page ?? null,
      chunk.text,
      hash,
    );
    const id = (database.query("SELECT last_insert_rowid() AS id").get() as { id: number }).id;
    const terms = extractIdentifierTerms(`${title}\n${chunk.text}`).join(" ");
    insertFts.run(id, title, chunk.text, terms);
  }
}

function insertGraph(database: Database, path: string, extracted: ExtractedFile): void {
  const insertSymbol = database.query(
    `INSERT INTO symbols (path, name, qualified_name, kind, start_line, end_line)
     VALUES (?, ?, ?, ?, ?, ?)`,
  );
  for (const s of extracted.symbols) {
    insertSymbol.run(path, s.name, s.qualifiedName, s.kind, s.startLine, s.endLine);
  }
  const insertEdge = database.query(
    `INSERT INTO edges (path, kind, from_qualified_name, target_name, line)
     VALUES (?, ?, ?, ?, ?)`,
  );
  for (const e of extracted.edges) {
    insertEdge.run(path, e.kind, e.fromQualifiedName ?? null, e.targetName, e.line);
  }
}

function insertFile(database: Database, file: DiscoveredFile, hash: string): void {
  database
    .query(
      `INSERT INTO files (path, kind, language, size_bytes, mtime_ms, hash, indexed_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      file.path,
      file.kind,
      file.language ?? null,
      file.sizeBytes,
      file.mtimeMs,
      hash,
      new Date().toISOString(),
    );
}

function count(database: Database, table: string): number {
  return (database.query(`SELECT count(*) AS total FROM ${table}`).get() as { total: number })
    .total;
}

function readStats(database: Database): KnowledgeStats {
  const rows = database.query("SELECT kind, count(*) AS total FROM files GROUP BY kind").all() as {
    kind: string;
    total: number;
  }[];
  return {
    filesByKind: Object.fromEntries(rows.map((row) => [row.kind, row.total])),
    chunks: count(database, "chunks"),
    symbols: count(database, "symbols"),
    edges: count(database, "edges"),
    vectors: hasVectorTable(database) ? count(database, "chunk_vectors") : 0,
  };
}

export function openKnowledgeStore(options: KnowledgeStoreOptions): KnowledgeStore {
  const database = openKnowledgeDatabase(
    options.dbPath,
    options.dimensions,
    options.vectorExtensionPath,
  );
  const hasVectors = hasVectorTable(database);
  const requireVectors = (operation: string): void => {
    if (hasVectors) return;
    throw new Error(`${operation} exige a extensão sqlite-vec; o índice foi aberto sem ela`);
  };
  const replaceFileInTransaction = database.transaction(
    (file: DiscoveredFile, hash: string, extracted: ExtractedFile) => {
      deletePaths(database, [file.path]);
      insertFile(database, file, hash);
      insertChunks(database, file.path, hash, extracted);
      insertGraph(database, file.path, extracted);
    },
  );
  const removeInTransaction = database.transaction((paths: readonly string[]) =>
    deletePaths(database, paths),
  );

  return {
    getFileStates() {
      const rows = database.query("SELECT path, hash, mtime_ms, size_bytes FROM files").all() as {
        path: string;
        hash: string;
        mtime_ms: number;
        size_bytes: number;
      }[];
      return new Map(
        rows.map((r) => [r.path, { hash: r.hash, mtimeMs: r.mtime_ms, sizeBytes: r.size_bytes }]),
      );
    },
    replaceFile: (file, hash, extracted) => replaceFileInTransaction(file, hash, extracted),
    touchFile(path, mtimeMs, sizeBytes) {
      database
        .query("UPDATE files SET mtime_ms = ?, size_bytes = ? WHERE path = ?")
        .run(mtimeMs, sizeBytes, path);
    },
    removeFiles: (paths) => removeInTransaction(paths),
    getMeta(key) {
      const row = database.query("SELECT value FROM meta WHERE key = ?").get(key) as {
        value: string;
      } | null;
      return row?.value;
    },
    setMeta(key, value) {
      database.query("INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)").run(key, value);
    },
    listFiles: () => listIndexedFiles(database),
    findCentralSymbols: (limit) => findCentralSymbols(database, limit),
    getFirstChunkText: (path) => getFirstChunkText(database, path),
    getSymbol: (path, qualifiedName) => findSymbolByQualifiedName(database, path, qualifiedName),
    searchFts(query, limit) {
      const ftsQuery = buildFtsQuery(query);
      if (ftsQuery === "") return [];
      const rows = database
        .query(
          `SELECT rowid, bm25(chunks_fts, ${BM25_WEIGHTS}) AS rank FROM chunks_fts
           WHERE chunks_fts MATCH ? ORDER BY rank LIMIT ?`,
        )
        .all(ftsQuery, limit) as { rowid: number; rank: number }[];
      return rows.map((row) => ({ chunkId: row.rowid, rank: row.rank }));
    },
    chunkIdsMissingVectors(limit) {
      if (!hasVectors) return [];
      const rows = database
        .query("SELECT id FROM chunks WHERE id NOT IN (SELECT rowid FROM chunk_vectors) LIMIT ?")
        .all(limit) as { id: number }[];
      return rows.map((row) => row.id);
    },
    getChunkTexts(ids) {
      if (ids.length === 0) return new Map();
      const rows = database
        .query(`SELECT id, text FROM chunks WHERE id IN (${placeholders(ids.length)})`)
        .all(...ids) as { id: number; text: string }[];
      return new Map(rows.map((row) => [row.id, row.text]));
    },
    saveVectors(entries) {
      requireVectors("saveVectors");
      const insert = database.query(
        "INSERT OR REPLACE INTO chunk_vectors (rowid, embedding) VALUES (?, ?)",
      );
      database.transaction(() => {
        for (const entry of entries) insert.run(BigInt(entry.chunkId), toBlob(entry.vector));
      })();
    },
    searchVectors(vector, limit) {
      requireVectors("searchVectors");
      const rows = database
        .query(
          "SELECT rowid, distance FROM chunk_vectors WHERE embedding MATCH ? AND k = ? ORDER BY distance",
        )
        .all(toBlob(vector), limit) as { rowid: number; distance: number }[];
      return rows.map((row) => ({ chunkId: Number(row.rowid), distance: row.distance }));
    },
    hasVectorSupport: () => hasVectors,
    getChunks(ids) {
      if (ids.length === 0) return [];
      const rows = database
        .query(
          `SELECT c.*, f.kind AS file_kind FROM chunks c JOIN files f ON f.path = c.path
           WHERE c.id IN (${placeholders(ids.length)})`,
        )
        .all(...ids) as ChunkRow[];
      const byId = new Map(rows.map((row) => [row.id, toStoredChunk(row)]));
      return ids.flatMap((id) => byId.get(id) ?? []);
    },
    findSymbols: (pattern, limit) => findSymbols(database, pattern, limit),
    getSymbolChunkId: (location) => getSymbolChunkId(database, location),
    findCallers: (name, limit) => findCallers(database, name, limit),
    findCallees: (path, qualifiedName) => findCallees(database, path, qualifiedName),
    getStats: () => readStats(database),
    close: () => database.close(),
  };
}
