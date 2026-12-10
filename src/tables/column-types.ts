/** Inferência de tipo por coluna. Células vazias são nulos e não entram na inferência. */

export type ColumnType = "number" | "date" | "boolean" | "text";

const LEADING_ZERO_INTEGER = /^[+-]?0\d+$/;
const PLAIN_INTEGER = /^[+-]?\d+$/;
const GROUPED_INTEGER = (separator: string) =>
  new RegExp(`^[+-]?\\d{1,3}(?:\\${separator}\\d{3})+$`);
const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})(?:[T ].*)?$/;
const BR_DATE = /^(\d{2})\/(\d{2})\/(\d{4})$/;
const TRUE_WORDS: ReadonlySet<string> = new Set(["true", "sim", "yes", "verdadeiro"]);
const FALSE_WORDS: ReadonlySet<string> = new Set(["false", "nao", "não", "no", "falso"]);

type NumberParts = Readonly<{ integer: string; fraction: string; thousands: string }>;

/** Decide quem é o decimal: o último separador quando há os dois; um único separador é decimal. */
function splitNumber(text: string): NumberParts | undefined {
  const lastDot = text.lastIndexOf(".");
  const lastComma = text.lastIndexOf(",");
  const occurrences = (char: string) => text.split(char).length - 1;
  const decimalAt = Math.max(lastDot, lastComma);
  if (decimalAt === -1) return { integer: text, fraction: "", thousands: "" };
  const decimalChar = text.charAt(decimalAt);
  const isOnlyKind = lastDot === -1 || lastComma === -1;
  if (isOnlyKind && occurrences(decimalChar) > 1) {
    return { integer: text, fraction: "", thousands: decimalChar };
  }
  const thousands = decimalChar === "." ? "," : ".";
  return { integer: text.slice(0, decimalAt), fraction: text.slice(decimalAt + 1), thousands };
}

function isValidInteger(parts: NumberParts): boolean {
  if (PLAIN_INTEGER.test(parts.integer)) return true;
  return parts.thousands !== "" && GROUPED_INTEGER(parts.thousands).test(parts.integer);
}

/** Aceita `1.234,56` (pt-BR) e `1,234.56`. `1.234` e `1,234` valem como decimal (pt-BR é o caso comum). */
export function parseNumber(raw: string): number | undefined {
  const text = raw.trim();
  if (text === "" || LEADING_ZERO_INTEGER.test(text)) return undefined;
  const parts = splitNumber(text);
  if (!parts || !isValidInteger(parts)) return undefined;
  if (parts.fraction !== "" && !/^\d+$/.test(parts.fraction)) return undefined;
  const cleaned = parts.thousands ? parts.integer.replaceAll(parts.thousands, "") : parts.integer;
  return Number(parts.fraction ? `${cleaned}.${parts.fraction}` : cleaned);
}

type DateParts = Readonly<{ year: number; month: number; day: number }>;

function matchDateParts(text: string): DateParts | undefined {
  const iso = ISO_DATE.exec(text);
  if (iso) return { year: Number(iso[1]), month: Number(iso[2]), day: Number(iso[3]) };
  const br = BR_DATE.exec(text);
  return br ? { year: Number(br[3]), month: Number(br[2]), day: Number(br[1]) } : undefined;
}

/** Data ISO (aaaa-mm-dd) ou dd/mm/aaaa, em milissegundos UTC; datas impossíveis (31/02) não valem. */
export function parseDate(raw: string): number | undefined {
  const parts = matchDateParts(raw.trim());
  if (!parts) return undefined;
  const value = Date.UTC(parts.year, parts.month - 1, parts.day);
  const date = new Date(value);
  const isReal = date.getUTCMonth() === parts.month - 1 && date.getUTCDate() === parts.day;
  return isReal ? value : undefined;
}

export function parseBoolean(raw: string): boolean | undefined {
  const word = raw.trim().toLowerCase();
  if (TRUE_WORDS.has(word)) return true;
  return FALSE_WORDS.has(word) ? false : undefined;
}

export function formatDate(milliseconds: number): string {
  return new Date(milliseconds).toISOString().slice(0, 10);
}

const TYPE_PARSERS: readonly (readonly [ColumnType, (cell: string) => unknown])[] = [
  ["number", parseNumber],
  ["date", parseDate],
  ["boolean", parseBoolean],
];

export function inferColumnType(cells: readonly string[]): ColumnType {
  const filled = cells.filter((cell) => cell.trim() !== "");
  if (filled.length === 0) return "text";
  const match = TYPE_PARSERS.find(([, parse]) => filled.every((cell) => parse(cell) !== undefined));
  return match ? match[0] : "text";
}
