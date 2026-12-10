import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { z } from "zod";
import type { PermissionDecision, WorkspacePolicy } from "./policy.ts";

const DecisionSchema = z.enum(["allow", "ask", "deny"]);
const PermissionsFileSchema = z.object({
  version: z.literal(1),
  workspaces: z.record(z.string(), z.record(z.string(), DecisionSchema)),
});
type PermissionsFile = z.infer<typeof PermissionsFileSchema>;

export type PolicyStore = Readonly<{
  forWorkspace: (workspace: string) => WorkspacePolicy;
  set: (workspace: string, tool: string, decision: PermissionDecision) => void;
  /** Sem `tool`, apaga todas as regras do workspace. */
  reset: (workspace: string, tool?: string) => void;
}>;

function readFileOrEmpty(filePath: string): PermissionsFile {
  const empty: PermissionsFile = { version: 1, workspaces: {} };
  let text: string;
  try {
    text = readFileSync(filePath, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return empty;
    throw error;
  }
  const parsed = PermissionsFileSchema.safeParse(JSON.parse(text));
  if (!parsed.success)
    throw new Error(
      `Arquivo de permissões inválido (${filePath}): ${parsed.error.issues.map((issue) => issue.message).join("; ")}. Esperado: { version: 1, workspaces }.`,
    );
  return parsed.data;
}

/** Escrita atômica: tmp + rename, para nunca deixar o arquivo pela metade. */
function writeAtomic(filePath: string, content: PermissionsFile): void {
  mkdirSync(dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.tmp`;
  writeFileSync(tmpPath, `${JSON.stringify(content, null, 2)}\n`, { mode: 0o600 });
  renameSync(tmpPath, filePath);
}

/** Guarda as regras por workspace em `~/.sime/config`, pasta que as ferramentas nunca enxergam. */
export function openPolicyStore(filePath: string): PolicyStore {
  function update(
    change: (workspaces: Record<string, Record<string, PermissionDecision>>) => void,
  ) {
    const current = readFileOrEmpty(filePath);
    const workspaces = structuredClone(current.workspaces);
    change(workspaces);
    writeAtomic(filePath, { version: 1, workspaces });
  }
  return {
    forWorkspace: (workspace) => readFileOrEmpty(filePath).workspaces[workspace] ?? {},
    set: (workspace, tool, decision) =>
      update((workspaces) => {
        workspaces[workspace] = { ...workspaces[workspace], [tool]: decision };
      }),
    reset: (workspace, tool) =>
      update((workspaces) => {
        if (tool === undefined) return void delete workspaces[workspace];
        const { [tool]: _removed, ...rest } = workspaces[workspace] ?? {};
        workspaces[workspace] = rest;
      }),
  };
}
