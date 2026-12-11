import { expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  delegableCatalog,
  describeAgentsForPrompt,
  loadAgentCatalog,
} from "../../src/agents/catalog.ts";
import { makeWorkspace } from "../helpers.ts";
import { makeCatalog, realToolNames } from "./support.ts";

const VALID_USER_AGENT = `---
id: explorer
name: Meu explorador
description: "Versão do usuário"
tools:
  - read_file
---
Prompt do usuário.
`;

function userDir(files: Record<string, string>): string {
  const dir = join(makeWorkspace(), "agents");
  mkdirSync(dir);
  for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text);
  return dir;
}

test("embutidos são válidos contra as ferramentas reais da sessão", async () => {
  const catalog = await makeCatalog();
  const ids = catalog.list().map((agent) => agent.id);
  expect(ids).toEqual([
    "explorer",
    "developer",
    "debugger",
    "reviewer",
    "tester",
    "documenter",
    "researcher",
    "analyst",
    "automator",
    "contextualizer",
  ]);
  expect(catalog.warnings).toEqual([]);
  expect(realToolNames()).toContain("recall");
});

test("agente do usuário sobrescreve o embutido pelo id", async () => {
  const catalog = await loadAgentCatalog({
    userAgentsDir: userDir({ "explorer.md": VALID_USER_AGENT }),
    knownTools: realToolNames(),
  });
  const agent = catalog.get("explorer");
  expect(agent?.source).toBe("user");
  expect(agent?.systemPrompt).toBe("Prompt do usuário.");
  expect(catalog.list()).toHaveLength(10);
});

test("arquivo inválido ou com ferramenta desconhecida vira warning e é ignorado", async () => {
  const catalog = await loadAgentCatalog({
    userAgentsDir: userDir({
      "sem-front.md": "só texto",
      "ferramenta.md": VALID_USER_AGENT.replace("read_file", "voar"),
      "id-ruim.md": VALID_USER_AGENT.replace("id: explorer", "id: Ruim Id"),
    }),
    knownTools: realToolNames(),
  });
  expect(catalog.warnings).toHaveLength(3);
  expect(catalog.warnings.join("\n")).toContain("ferramenta desconhecida em tools: voar");
  expect(catalog.get("explorer")?.source).toBe("builtin");
});

test("embutido com ferramenta desconhecida lança erro", async () => {
  await expect(
    loadAgentCatalog({ userAgentsDir: "/nonexistent", knownTools: ["read_file"] }),
  ).rejects.toThrow("Agente embutido");
});

test("describeAgentsForPrompt lista id e descrição, sem o agente interno de contexto", async () => {
  const text = describeAgentsForPrompt(delegableCatalog(await makeCatalog()));
  expect(text.split("\n")).toHaveLength(9);
  expect(text).not.toContain("contextualizer");
  expect(text).toStartWith("- explorer: ");
});

test("ferramenta MCP de servidor que não subiu é retirada sem invalidar o agente", async () => {
  const withMcp = VALID_USER_AGENT.replace(
    "  - read_file",
    "  - read_file\n  - mcp__github__list_issues",
  );
  const catalog = await loadAgentCatalog({
    userAgentsDir: userDir({ "explorer.md": withMcp }),
    knownTools: realToolNames(),
  });
  expect(catalog.warnings).toEqual([]);
  expect(catalog.get("explorer")?.tools).toEqual(["read_file"]);
});
