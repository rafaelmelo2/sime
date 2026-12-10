import { extname } from "node:path";
import bashWasm from "@vscode/tree-sitter-wasm/wasm/tree-sitter-bash.wasm" with { type: "file" };
import csharpWasm from "@vscode/tree-sitter-wasm/wasm/tree-sitter-c-sharp.wasm" with {
  type: "file",
};
import cppWasm from "@vscode/tree-sitter-wasm/wasm/tree-sitter-cpp.wasm" with { type: "file" };
import goWasm from "@vscode/tree-sitter-wasm/wasm/tree-sitter-go.wasm" with { type: "file" };
import javaWasm from "@vscode/tree-sitter-wasm/wasm/tree-sitter-java.wasm" with { type: "file" };
import javascriptWasm from "@vscode/tree-sitter-wasm/wasm/tree-sitter-javascript.wasm" with {
  type: "file",
};
import phpWasm from "@vscode/tree-sitter-wasm/wasm/tree-sitter-php.wasm" with { type: "file" };
import pythonWasm from "@vscode/tree-sitter-wasm/wasm/tree-sitter-python.wasm" with {
  type: "file",
};
import rubyWasm from "@vscode/tree-sitter-wasm/wasm/tree-sitter-ruby.wasm" with { type: "file" };
import rustWasm from "@vscode/tree-sitter-wasm/wasm/tree-sitter-rust.wasm" with { type: "file" };
import tsxWasm from "@vscode/tree-sitter-wasm/wasm/tree-sitter-tsx.wasm" with { type: "file" };
import typescriptWasm from "@vscode/tree-sitter-wasm/wasm/tree-sitter-typescript.wasm" with {
  type: "file",
};
import {
  GO_QUERIES,
  JAVA_QUERIES,
  JAVASCRIPT_QUERIES,
  type LanguageQueries,
  PYTHON_QUERIES,
  RUST_QUERIES,
  TYPESCRIPT_QUERIES,
} from "./language-queries.ts";

export type LanguageSpec = Readonly<{
  id: string;
  /** Caminho do wasm da gramática; funciona em dev e dentro do binário compilado. */
  wasmPath: string;
  /** Ausente: a linguagem só gera chunks por janela de linhas. */
  queries?: LanguageQueries;
}>;

type LanguageEntry = Readonly<{ spec: LanguageSpec; extensions: readonly string[] }>;

const LANGUAGE_ENTRIES: readonly LanguageEntry[] = [
  {
    spec: { id: "typescript", wasmPath: typescriptWasm, queries: TYPESCRIPT_QUERIES },
    extensions: [".ts", ".mts", ".cts"],
  },
  { spec: { id: "tsx", wasmPath: tsxWasm, queries: TYPESCRIPT_QUERIES }, extensions: [".tsx"] },
  {
    spec: { id: "javascript", wasmPath: javascriptWasm, queries: JAVASCRIPT_QUERIES },
    extensions: [".js", ".mjs", ".cjs", ".jsx"],
  },
  { spec: { id: "python", wasmPath: pythonWasm, queries: PYTHON_QUERIES }, extensions: [".py"] },
  { spec: { id: "go", wasmPath: goWasm, queries: GO_QUERIES }, extensions: [".go"] },
  { spec: { id: "rust", wasmPath: rustWasm, queries: RUST_QUERIES }, extensions: [".rs"] },
  { spec: { id: "java", wasmPath: javaWasm, queries: JAVA_QUERIES }, extensions: [".java"] },
  { spec: { id: "c-sharp", wasmPath: csharpWasm }, extensions: [".cs"] },
  { spec: { id: "cpp", wasmPath: cppWasm }, extensions: [".c", ".h", ".cc", ".cpp", ".hpp"] },
  { spec: { id: "ruby", wasmPath: rubyWasm }, extensions: [".rb"] },
  { spec: { id: "php", wasmPath: phpWasm }, extensions: [".php"] },
  { spec: { id: "bash", wasmPath: bashWasm }, extensions: [".sh", ".bash"] },
];

const SPEC_BY_EXTENSION: ReadonlyMap<string, LanguageSpec> = new Map(
  LANGUAGE_ENTRIES.flatMap((entry) => entry.extensions.map((ext) => [ext, entry.spec] as const)),
);

const SPEC_BY_ID: ReadonlyMap<string, LanguageSpec> = new Map(
  LANGUAGE_ENTRIES.map((entry) => [entry.spec.id, entry.spec] as const),
);

export function languageForPath(path: string): LanguageSpec | undefined {
  return SPEC_BY_EXTENSION.get(extname(path).toLowerCase());
}

export function languageForId(id: string): LanguageSpec | undefined {
  return SPEC_BY_ID.get(id);
}
