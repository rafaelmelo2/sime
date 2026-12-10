import { z } from "zod";
import type { ToolSpec } from "../providers/types.ts";
import type { ToolContext, ToolDefinition, ToolOutcome, ToolRegistry } from "./types.ts";

/** Ferramenta com o tipo de entrada apagado: validação e execução ficam dentro do closure. */
export type RegisteredTool = Readonly<{
  name: string;
  spec: ToolSpec;
  invoke: (rawInput: unknown, context: ToolContext) => Promise<ToolOutcome>;
}>;

function formatValidationError(name: string, error: z.ZodError): string {
  const issues = error.issues.map(
    (issue) => `${issue.path.join(".") || "(raiz)"}: ${issue.message}`,
  );
  return `Entrada inválida para ${name}: ${issues.join("; ")}.`;
}

async function runWithPolicy<Input>(
  definition: ToolDefinition<Input>,
  input: Input,
  context: ToolContext,
): Promise<ToolOutcome> {
  // Aprovação só para o que muda o mundo do usuário. `internal` grava apenas nos bancos do
  // sime, e o usuário revisa e confirma o resultado por /memory.
  if (definition.risk === "write" || definition.risk === "execute") {
    const summary = definition.describeCall(input, context);
    const approved = await context.requestApproval({ tool: definition.name, summary });
    if (!approved)
      return { ok: false, output: `O usuário negou a execução de ${definition.name}.` };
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
    invoke: async (rawInput, context) => {
      const parsed = definition.inputSchema.safeParse(rawInput);
      if (!parsed.success)
        return { ok: false, output: formatValidationError(definition.name, parsed.error) };
      return runWithPolicy(definition, parsed.data, context);
    },
  };
}

function describeFailure(name: string, error: unknown): ToolOutcome {
  const message = error instanceof Error ? error.message : String(error);
  return { ok: false, output: `Falha em ${name}: ${message}` };
}

export function createToolRegistry(tools: readonly RegisteredTool[]): ToolRegistry {
  const byName = new Map(tools.map((tool) => [tool.name, tool]));
  return {
    specs: () => tools.map((tool) => tool.spec),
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
