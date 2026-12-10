const SUMMARY_MAX_LENGTH = 60;
export const OUTPUT_MAX_LENGTH = 2000;

export function truncate(text: string, maxLength: number): string {
  return text.length > maxLength ? `${text.slice(0, maxLength - 1)}…` : text;
}

/** Resumo de uma linha do input da ferramenta; o input é `unknown` porque vem do modelo. */
export function summarizeToolInput(input: unknown): string {
  if (typeof input === "string") return truncate(input, SUMMARY_MAX_LENGTH);
  const serialized = JSON.stringify(input) ?? "";
  return truncate(serialized.replace(/\s+/g, " "), SUMMARY_MAX_LENGTH);
}
