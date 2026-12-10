import { z } from "zod";

/** Distinção exigida pela SPEC §8: fato confirmado, inferência, temporário e desatualizado. */
export const MemoryScopeSchema = z.enum(["global", "workspace"]);
export const MemoryKindSchema = z.enum(["preference", "decision", "fact", "note"]);
export const MemoryStatusSchema = z.enum(["confirmed", "inferred", "temporary", "stale"]);

export type MemoryScope = z.infer<typeof MemoryScopeSchema>;
export type MemoryKind = z.infer<typeof MemoryKindSchema>;
export type MemoryStatus = z.infer<typeof MemoryStatusSchema>;

export const NewMemorySchema = z
  .object({
    scope: MemoryScopeSchema,
    /** Obrigatório no escopo workspace; proibido no global. */
    workspace: z.string().min(1).nullable().default(null),
    kind: MemoryKindSchema,
    status: MemoryStatusSchema.default("inferred"),
    text: z.string().trim().min(1),
    /** Origem da memória, ex.: id da sessão. */
    source: z.string().nullable().default(null),
  })
  .refine((memory) => (memory.scope === "workspace") === (memory.workspace !== null), {
    message: "workspace é obrigatório no escopo workspace e deve ser nulo no escopo global",
  });

export type NewMemory = z.input<typeof NewMemorySchema>;

export type MemoryRecord = Readonly<{
  id: number;
  scope: MemoryScope;
  workspace: string | null;
  kind: MemoryKind;
  status: MemoryStatus;
  text: string;
  source: string | null;
  createdAt: string;
  updatedAt: string;
}>;

export type MemoryQueryOptions = Readonly<{ workspace: string; limit: number }>;
export type MemoryListOptions = Readonly<{ workspace: string; includeStale?: boolean }>;

export type MemoryStore = Readonly<{
  add: (input: NewMemory) => MemoryRecord;
  search: (query: string, options: MemoryQueryOptions) => MemoryRecord[];
  list: (options: MemoryListOptions) => MemoryRecord[];
  updateStatus: (id: number, status: MemoryStatus) => MemoryRecord;
  updateText: (id: number, text: string) => MemoryRecord;
  remove: (id: number) => void;
  listForPrompt: (workspace: string, limit: number) => MemoryRecord[];
  close: () => void;
}>;
