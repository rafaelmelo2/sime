import { z } from "zod";
import { defaultDecision } from "../permissions/policy.ts";
import type { ToolSpec } from "../providers/types.ts";
import type { ToolContext, ToolDefinition, ToolOutcome, ToolRegistry, ToolRisk } from "./types.ts";

/** Ferramenta com o tipo de entrada apagado: validação e execução ficam dentro do closure. */
export type RegisteredTool = Readonly<{
  name: string;
  spec: ToolSpec;
  risk: ToolRisk;
  invoke: (rawInput: unknown, context: ToolContext) => Promise<ToolOutcome>;
}>;

function formatValidationError(name: string, error: z.ZodError): string {
  const issues = error.issues.map(
    (issue) => `${issue.path.join(".") || "(raiz)"}: ${issue.message}`,
  );
  return `Entrada inválida para ${name}: ${issues.join("; ")}.`;
}

/** Prefixo da recusa do usuário; o validador de checks o reconhece para não chamar de falha de teste. */
export const USER_DENIED_OUTPUT_PREFIX = "O usuário negou";

export const DENIED_BY_POLICY_OUTPUT =
  "Ferramenta bloqueada pela política de permissões deste workspace (/permissions).";

async function runWithPolicy<Input>(
  definition: ToolDefinition<Input>,
  input: Input,
  context: ToolContext,
): Promise<ToolOutcome> {
  const decide = context.permissionFor ?? ((_tool, risk) => defaultDecision(risk));
  const decision = decide(definition.name, definition.risk);
  if (decision === "deny") return { ok: false, output: DENIED_BY_POLICY_OUTPUT };
  // `ask` só para o que muda o mundo do usuário (padrão de write e execute). `internal` grava
  // apenas nos bancos do sime, e o usuário revisa e confirma o resultado por /memory.
  if (decision === "ask") {
    const summary = definition.describeCall(input, context);
    const approved = await context.requestApproval({ tool: definition.name, summary });
    if (!approved)
      return {
        ok: false,
        output: `${USER_DENIED_OUTPUT_PREFIX} a execução de ${definition.name}.`,
      };
  }
  return definition.run(input, context);
}

export function defineTool<Input>(definition: ToolDefinition<Input>): RegisteredTool {
  const { $schema: _schema, ...inputSchema } = z.toJSONSchema(definition.inputSchema, {
    io: "input",
  });
  return {
    name: definition.name,
    spec: { name: definition.name, description: definition.description, inputSchema },
    risk: definition.risk,
    invoke: async (rawInput, context) => {
      const parsed = definition.inputSchema.safeParse(rawInput);
      if (!parsed.success)
        return { ok: false, output: formatValidationError(definition.name, parsed.error) };
      return runWithPolicy(definition, parsed.data, context);
    },
  };
}

/**
 * Ferramenta cujo schema já é JSON Schema (vindo de servidor MCP). O zod valida só que a entrada é
 * um objeto; o schema original segue ao provedor sem conversão, e o servidor valida o resto.
 */
export function defineToolWithJsonSchema(
  definition: Omit<ToolDefinition<Record<string, unknown>>, "inputSchema">,
  jsonSchema: Readonly<Record<string, unknown>>,
): RegisteredTool {
  const tool = defineTool({ ...definition, inputSchema: z.record(z.string(), z.unknown()) });
  return { ...tool, spec: { ...tool.spec, inputSchema: jsonSchema } };
}

function describeFailure(name: string, error: unknown): ToolOutcome {
  const message = error instanceof Error ? error.message : String(error);
  return { ok: false, output: `Falha em ${name}: ${message}` };
}

export function createToolRegistry(tools: readonly RegisteredTool[]): ToolRegistry {
  const byName = new Map(tools.map((tool) => [tool.name, tool]));
  return {
    specs: () => tools.map((tool) => tool.spec),
    risks: () => tools.map((tool) => ({ tool: tool.name, risk: tool.risk })),
    execute: async (name, rawInput, context) => {
      const tool = byName.get(name);
      if (!tool) {
        return {
          ok: false,
          output: `Ferramenta desconhecida: "${name}". Disponíveis: ${[...byName.keys()].join(", ")}.`,
        };
      }
      try {
        return await tool.invoke(rawInput, context);
      } catch (error) {
        return describeFailure(name, error);
      }
    },
  };
}
