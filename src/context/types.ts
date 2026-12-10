/**
 * Contratos do Context Engine (SPEC §7). Toda informação recuperada guarda a
 * fonte: caminho relativo ao workspace, hash do arquivo e posição (§7.3).
 */

/** Escopo da Fase 2 decidido pelo dono (código, Markdown e PDF), mais DOCX desde o ADR 0007. */
export type FileKind = "code" | "markdown" | "pdf" | "docx";

export type DiscoveredFile = Readonly<{
  /** Caminho relativo à raiz do workspace, com `/` como separador. */
  path: string;
  kind: FileKind;
  /** Id da linguagem Tree-sitter (ex.: "typescript"); ausente em Markdown, PDF e DOCX. */
  language?: string;
  sizeBytes: number;
  mtimeMs: number;
}>;

export type ChunkKind = "symbol" | "section" | "page" | "window";

/** Trecho indexável, ainda sem id de banco. Linhas começam em 1, inclusivas. */
export type ChunkDraft = Readonly<{
  kind: ChunkKind;
  startLine: number;
  endLine: number;
  /** Página do PDF (começa em 1); ausente fora de PDF. */
  page?: number;
  /** Nome qualificado do símbolo ou caminho de cabeçalhos da seção. */
  title?: string;
  text: string;
}>;

export type SymbolKind = "function" | "method" | "class" | "interface" | "type" | "enum" | "module";

export type SymbolDraft = Readonly<{
  name: string;
  /** Ex.: "Harness.sendUserMessage"; igual a `name` no nível do arquivo. */
  qualifiedName: string;
  kind: SymbolKind;
  startLine: number;
  endLine: number;
}>;

export type EdgeKind = "calls" | "imports";

/**
 * Aresta saindo de um símbolo (ou do arquivo, quando `fromQualifiedName` é
 * ausente). O alvo é só um nome: a resolução para símbolos acontece na consulta,
 * porque o parser vê um arquivo por vez.
 */
export type EdgeDraft = Readonly<{
  kind: EdgeKind;
  fromQualifiedName?: string;
  /** Nome chamado (último segmento, ex.: "baz" em `this.baz()`) ou módulo importado. */
  targetName: string;
  line: number;
}>;

/** Resultado da extração de um arquivo, pronto para gravar no índice. */
export type ExtractedFile = Readonly<{
  chunks: readonly ChunkDraft[];
  symbols: readonly SymbolDraft[];
  edges: readonly EdgeDraft[];
}>;

export type StoredChunk = ChunkDraft &
  Readonly<{ id: number; path: string; fileKind: FileKind; fileHash: string }>;

export type StoredSymbol = SymbolDraft & Readonly<{ id: number; path: string }>;

export type RetrievalSource = "fts" | "vector" | "graph";

export type SearchHit = Readonly<{
  chunk: StoredChunk;
  score: number;
  sources: readonly RetrievalSource[];
  /** Arquivo mudou no disco depois da indexação (SPEC §7.4, informação desatualizada). */
  isStale: boolean;
}>;

/** Gera vetores normalizados; documentos e consultas usam prompts diferentes. */
export type Embedder = Readonly<{
  dimensions: number;
  embedDocuments: (texts: readonly string[], signal?: AbortSignal) => Promise<Float32Array[]>;
  embedQuery: (text: string, signal?: AbortSignal) => Promise<Float32Array>;
}>;

/** Estimativa conservadora para orçamento; o tokenizer real não está disponível no processo. */
export const CHARS_PER_TOKEN = 3.5;

export function estimateTokens(text: string): number {
  return Math.ceil(text.length / CHARS_PER_TOKEN);
}
