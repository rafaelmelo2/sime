import { z } from "zod";

/** Tempo limite padrão de uma tarefa do benchmark, em segundos. */
export const DEFAULT_TASK_TIMEOUT_SECONDS = 300;
/** Tempo limite padrão de um comando de verificação, em segundos. */
export const DEFAULT_CHECK_TIMEOUT_SECONDS = 60;

/** O tipo de uso real que a tarefa representa; o resumo agrupa por ele. */
export const TaskCategorySchema = z.enum([
  "fix-bug",
  "add-feature",
  "code-question",
  "find-definition",
  "refactor",
  "table",
  "flow",
]);
export type TaskCategory = z.infer<typeof TaskCategorySchema>;

const RegexSchema = z
  .string()
  .min(1)
  .refine(
    (source) => {
      try {
        new RegExp(source);
        return true;
      } catch {
        return false;
      }
    },
    { message: "expressão regular inválida" },
  );

/** Caminho relativo à cópia do fixture: sem `..` e sem barra no começo. */
const RelativePathSchema = z
  .string()
  .min(1)
  .refine((path) => !path.startsWith("/") && !path.split("/").includes(".."), {
    message: "caminho deve ser relativo e sem '..'",
  });

/**
 * Verificações automáticas, rodadas depois de o turno terminar. `command` roda na cópia;
 * `inject` copia arquivos de `bench/tasks` para a cópia antes (testes escondidos do modelo).
 */
export const CheckSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("command"),
    run: z.string().min(1),
    expectExit: z.number().int().default(0),
    timeoutSeconds: z.number().int().positive().default(DEFAULT_CHECK_TIMEOUT_SECONDS),
    inject: z.record(RelativePathSchema, RelativePathSchema).default({}),
  }),
  z.object({
    kind: z.literal("answer-matches"),
    pattern: RegexSchema,
    flags: z.string().default("i"),
  }),
  z.object({
    kind: z.literal("answer-order"),
    patterns: z.array(RegexSchema).min(2),
    flags: z.string().default("i"),
  }),
  z.object({
    kind: z.literal("file-matches"),
    path: RelativePathSchema,
    pattern: RegexSchema,
    flags: z.string().default("m"),
  }),
  z.object({
    kind: z.literal("file-not-matches"),
    path: RelativePathSchema,
    pattern: RegexSchema,
    flags: z.string().default("m"),
  }),
  z.object({ kind: z.literal("file-unchanged"), path: RelativePathSchema }),
  z.object({
    kind: z.literal("no-match-in-files"),
    pattern: RegexSchema,
    flags: z.string().default(""),
  }),
]);
export type Check = z.infer<typeof CheckSchema>;

export const BenchTaskSchema = z.object({
  id: z.string().regex(/^[a-z0-9][a-z0-9-]*$/, "id em kebab-case"),
  category: TaskCategorySchema,
  /** Pasta em `bench/fixtures`. */
  fixture: z.string().regex(/^[a-z0-9][a-z0-9-]*$/, "nome de pasta em kebab-case"),
  prompt: z.string().min(1),
  timeoutSeconds: z.number().int().positive().default(DEFAULT_TASK_TIMEOUT_SECONDS),
  checks: z.array(CheckSchema).min(1),
});
export type BenchTask = z.infer<typeof BenchTaskSchema>;
