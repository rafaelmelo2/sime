export const REDACTED = "[segredo omitido]";

const SECRET_PATTERNS: readonly RegExp[] = [
  /sk-ant-[A-Za-z0-9_-]{8,}/g,
  /sk-[A-Za-z0-9_-]{16,}/g,
  /gh[pousr]_[A-Za-z0-9]{20,}/g,
  /Bearer\s+[A-Za-z0-9._~+/=-]{8,}/g,
];

const SECRET_KEY =
  /(api[-_]?key|password|passwd|secret|authorization)$|^(token|access[-_]?token|auth[-_]?token)$/i;

export function redactString(text: string): string {
  return SECRET_PATTERNS.reduce((current, pattern) => current.replace(pattern, REDACTED), text);
}

/** Copia o valor mascarando padrões de chave em strings e campos com nome de segredo. */
export function redactSecrets<T>(value: T): T {
  return redactValue(value) as T;
}

function redactValue(value: unknown): unknown {
  if (typeof value === "string") return redactString(value);
  if (Array.isArray(value)) return value.map(redactValue);
  if (value === null || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, child]) => [
      key,
      SECRET_KEY.test(key) && typeof child === "string" ? REDACTED : redactValue(child),
    ]),
  );
}
