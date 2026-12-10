import { relative } from "node:path";
import { z } from "zod";
import { isForbiddenPath, resolveReadablePath } from "../permissions/path-guard.ts";
import { MAX_SEARCH_LINE_CHARS, MAX_SEARCH_RESULTS } from "./limits.ts";
import { defineTool } from "./registry.ts";
import { type SearchMatch, searchWithJavaScript } from "./search-fallback.ts";

const InputSchema = z.object({
  pattern: z.string().min(1).describe("Expressão regular a procurar"),
  path: z.string().optional().describe("Pasta ou arquivo; padrão: o workspace"),
  glob: z.string().optional().describe('Filtro de arquivos, por exemplo "*.ts"'),
});

const RG_LINE = /^(.+?):(\d+):(.*)$/;

export function parseRipgrepOutput(output: string): SearchMatch[] {
  const matches: SearchMatch[] = [];
  for (const raw of output.split("\n")) {
    const found = RG_LINE.exec(raw);
    if (found) matches.push({ file: found[1] ?? "", line: Number(found[2]), text: found[3] ?? "" });
  }
  return matches;
}

async function searchWithRipgrep(binary: string, root: string, pattern: string, glob?: string) {
  const args = [binary, "--line-number", "--no-heading", "--color", "never", "--with-filename"];
  if (glob) args.push("--glob", glob);
  const process = Bun.spawn([...args, "-e", pattern, "--", root], {
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, code] = await Promise.all([
    new Response(process.stdout).text(),
    new Response(process.stderr).text(),
    process.exited,
  ]);
  if (code > 1)
    throw new Error(`rg falhou (código ${code}) para o padrão "${pattern}": ${stderr.trim()}`);
  return parseRipgrepOutput(stdout);
}

function formatMatches(matches: readonly SearchMatch[], workspaceRoot: string): string {
  if (matches.length === 0) return "Nenhum resultado.";
  const lines = matches.slice(0, MAX_SEARCH_RESULTS).map((match) => {
    const text = match.text.slice(0, MAX_SEARCH_LINE_CHARS);
    return `${relative(workspaceRoot, match.file) || match.file}:${match.line}: ${text}`;
  });
  const notice =
    matches.length > MAX_SEARCH_RESULTS
      ? `\n[cortado em ${MAX_SEARCH_RESULTS} resultados; refine o padrão]`
      : "";
  return lines.join("\n") + notice;
}

async function findMatches(root: string, pattern: string, glob?: string): Promise<SearchMatch[]> {
  const ripgrep = Bun.which("rg");
  const found = ripgrep
    ? await searchWithRipgrep(ripgrep, root, pattern, glob)
    : searchWithJavaScript({
        root,
        pattern: new RegExp(pattern),
        glob,
        maxResults: MAX_SEARCH_RESULTS + 1,
      });
  return found.filter((match) => !isForbiddenPath(match.file));
}

export const searchTextTool = defineTool({
  name: "search_text",
  description:
    "Procura uma expressão regular nos arquivos do workspace. Devolve arquivo:linha: texto.",
  risk: "read",
  inputSchema: InputSchema,
  describeCall: (input) => `Buscar "${input.pattern}"`,
  run: async (input, context) => {
    const root = resolveReadablePath(input.path ?? ".", context);
    try {
      new RegExp(input.pattern);
    } catch {
      return { ok: false, output: `Expressão regular inválida: "${input.pattern}".` };
    }
    const matches = await findMatches(root, input.pattern, input.glob);
    return { ok: true, output: formatMatches(matches, context.workspaceRoot) };
  },
});
