import { Language, Parser, Query } from "@vscode/tree-sitter-wasm";
import runtimeWasmPath from "@vscode/tree-sitter-wasm/wasm/tree-sitter.wasm" with { type: "file" };
import { buildCodeChunks } from "./code-chunks.ts";
import { collectEdges, collectSymbols } from "./code-symbols.ts";
import type { LanguageQueries } from "./language-queries.ts";
import type { LanguageSpec } from "./languages.ts";
import type { ExtractedFile } from "./types.ts";

export type CodeParser = Readonly<{
  /** Só aceita linguagens com consultas; as demais vão direto para `chunkByLines`. */
  extract: (language: LanguageSpec, source: string) => Promise<ExtractedFile>;
}>;

type CompiledQueries = Readonly<{ definitions: Query; calls: Query; imports: Query }>;
type LoadedLanguage = Readonly<{ language: Language; queries: CompiledQueries }>;

function compileQueries(language: Language, queries: LanguageQueries): CompiledQueries {
  return {
    definitions: new Query(language, queries.definitions),
    calls: new Query(language, queries.calls),
    imports: new Query(language, queries.imports),
  };
}

async function loadLanguage(spec: LanguageSpec, queries: LanguageQueries): Promise<LoadedLanguage> {
  const language = await Language.load(spec.wasmPath);
  return { language, queries: compileQueries(language, queries) };
}

export function createCodeParser(): CodeParser {
  let parserPromise: Promise<Parser> | undefined;
  const languages = new Map<string, Promise<LoadedLanguage>>();

  // Init preguiçoso: abrir o chat não deve pagar o custo de carregar o runtime wasm.
  const getParser = (): Promise<Parser> => {
    parserPromise ??= Parser.init({ locateFile: () => runtimeWasmPath }).then(() => new Parser());
    return parserPromise;
  };

  const getLanguage = (spec: LanguageSpec, queries: LanguageQueries): Promise<LoadedLanguage> => {
    let loaded = languages.get(spec.id);
    if (!loaded) {
      loaded = loadLanguage(spec, queries);
      languages.set(spec.id, loaded);
    }
    return loaded;
  };

  async function extract(spec: LanguageSpec, source: string): Promise<ExtractedFile> {
    if (!spec.queries) {
      throw new Error(`Linguagem "${spec.id}" não tem consultas; use chunkByLines para ela.`);
    }
    const parser = await getParser();
    const { language, queries } = await getLanguage(spec, spec.queries);
    // Sem await entre setLanguage e parse: o Parser é compartilhado entre chamadas.
    parser.setLanguage(language);
    const tree = parser.parse(source);
    if (!tree) throw new Error(`Tree-sitter não devolveu árvore para a linguagem "${spec.id}".`);
    try {
      const symbols = collectSymbols(queries.definitions, tree.rootNode);
      const edges = [
        ...collectEdges(queries.calls, tree.rootNode, symbols, "calls"),
        ...collectEdges(queries.imports, tree.rootNode, symbols, "imports"),
      ];
      return {
        chunks: buildCodeChunks(source, symbols),
        symbols: symbols.map(({ name, qualifiedName, kind, startLine, endLine }) => ({
          name,
          qualifiedName,
          kind,
          startLine,
          endLine,
        })),
        edges,
      };
    } finally {
      tree.delete();
    }
  }

  return { extract };
}
