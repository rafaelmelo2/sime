const SUMMARY_MAX_LENGTH = 60;
export const OUTPUT_MAX_LENGTH = 2000;

export function truncate(text: string, maxLength: number): string {
  return text.length > maxLength ? `${text.slice(0, maxLength - 1)}…` : text;
}

type ToolInput = Readonly<Record<string, unknown>>;

function readText(input: ToolInput, key: string): string {
  const value = input[key];
  return typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
}

function withArgument(verb: string, argument: string): string {
  return argument === "" ? verb : `${verb} ${truncate(argument, SUMMARY_MAX_LENGTH)}`;
}

function formatSearch(input: ToolInput): string {
  const pattern = truncate(readText(input, "pattern"), SUMMARY_MAX_LENGTH);
  const place = readText(input, "path");
  return place === "" ? `Buscar "${pattern}"` : `Buscar "${pattern}" em ${place}`;
}

const TOOL_FORMATTERS: Readonly<Record<string, (input: ToolInput) => string>> = {
  read_file: (input) => withArgument("Ler", readText(input, "path")),
  list_dir: (input) => withArgument("Listar", readText(input, "path")),
  write_file: (input) => withArgument("Escrever", readText(input, "path")),
  edit_file: (input) => withArgument("Editar", readText(input, "path")),
  run_command: (input) => withArgument("Executar", readText(input, "command")),
  search_text: formatSearch,
  search_context: (input) => `Buscar contexto "${truncate(readText(input, "query"), 40)}"`,
  web_fetch: (input) => withArgument("Abrir", readText(input, "url")),
  web_browse: (input) => withArgument("Abrir no navegador", readText(input, "url")),
  write_xlsx: (input) => withArgument("Escrever", readText(input, "path")),
  write_docx: (input) => withArgument("Escrever", readText(input, "path")),
  web_search: (input) => `Pesquisar "${truncate(readText(input, "query"), 40)}"`,
  delegate_task: (input) => `Delegar → ${readText(input, "agent")}`,
};

function isToolInput(input: unknown): input is ToolInput {
  return typeof input === "object" && input !== null && !Array.isArray(input);
}

/** Resumo de uma linha do input em JSON, para ferramenta sem formato próprio. */
export function summarizeToolInput(input: unknown): string {
  if (typeof input === "string") return truncate(input, SUMMARY_MAX_LENGTH);
  const serialized = JSON.stringify(input) ?? "";
  return truncate(serialized.replace(/\s+/g, " "), SUMMARY_MAX_LENGTH);
}

/** Nome amigável da chamada; o input é `unknown` porque vem do modelo. */
export function formatToolCall(tool: string, input: unknown): string {
  const formatter = TOOL_FORMATTERS[tool];
  if (formatter && isToolInput(input)) return formatter(input);
  const summary = summarizeToolInput(input);
  return summary === "" || summary === "{}" ? tool : `${tool} ${summary}`;
}
