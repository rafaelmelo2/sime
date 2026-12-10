import type { z } from "zod";
import type { PermissionDecision } from "../permissions/policy.ts";
import type { ToolSpec } from "../providers/types.ts";

/**
 * Risco declarado pela ferramenta. A política de permissões decide o que precisa
 * de aprovação a partir dele (SPEC §14): leitura dentro das raízes é livre,
 * escrita e comando passam pelo usuário. `internal` só escreve nos bancos do
 * próprio sime (memória) e também é livre.
 */
export type ToolRisk = "read" | "internal" | "write" | "execute";

export type ApprovalRequest = Readonly<{ tool: string; summary: string }>;

export type ToolContext = Readonly<{
  workspaceRoot: string;
  readRoots: readonly string[];
  signal: AbortSignal;
  requestApproval: (request: ApprovalRequest) => Promise<boolean>;
  /** Decisão da política do workspace; sem ela vale o padrão do risco. */
  permissionFor?: (tool: string, risk: ToolRisk) => PermissionDecision;
}>;

export type ToolOutcome = Readonly<{ ok: boolean; output: string }>;

export type ToolDefinition<Input> = Readonly<{
  name: string;
  description: string;
  risk: ToolRisk;
  inputSchema: z.ZodType<Input>;
  /** Frase curta mostrada ao pedir aprovação. */
  describeCall: (input: Input, context: ToolContext) => string;
  run: (input: Input, context: ToolContext) => Promise<ToolOutcome>;
}>;

export type ToolRegistry = Readonly<{
  specs: () => readonly ToolSpec[];
  /** Risco declarado de cada ferramenta, separado de `specs` porque o spec vai ao provedor. */
  risks: () => readonly Readonly<{ tool: string; risk: ToolRisk }>[];
  execute: (name: string, rawInput: unknown, context: ToolContext) => Promise<ToolOutcome>;
}>;
