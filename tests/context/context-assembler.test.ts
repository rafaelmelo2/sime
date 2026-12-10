import { expect, test } from "bun:test";
import { assembleContext, STALE_NOTICE } from "../../src/context/context-assembler.ts";
import type { SearchOutcome } from "../../src/context/engine-types.ts";
import { estimateTokens, type SearchHit } from "../../src/context/types.ts";

function hit(partial: {
  id: number;
  path?: string;
  start: number;
  end: number;
  text?: string;
  page?: number;
  stale?: boolean;
  fileKind?: "code" | "pdf" | "markdown";
}): SearchHit {
  return {
    chunk: {
      id: partial.id,
      path: partial.path ?? "src/a.ts",
      fileKind: partial.fileKind ?? "code",
      fileHash: "h",
      kind: "symbol",
      startLine: partial.start,
      endLine: partial.end,
      title: `t${partial.id}`,
      text: partial.text ?? `corpo ${partial.id}`,
      ...(partial.page === undefined ? {} : { page: partial.page }),
    },
    score: 1,
    sources: ["fts", "vector"],
    isStale: partial.stale ?? false,
  };
}

function searchReturning(hits: SearchHit[], warnings: string[] = []) {
  return async (): Promise<SearchOutcome> => ({ hits, warnings });
}

test("consulta trivial devolve vazio sem buscar", async () => {
  let searched = false;
  const search = async (): Promise<SearchOutcome> => {
    searched = true;
    return { hits: [], warnings: [] };
  };
  for (const query of ["oi", "ok", "Obrigado!", "  ?? ", "ab"]) {
    const context = await assembleContext({ query, budgetTokens: 1000, search });
    expect(context).toEqual({ text: "", references: [], tokens: 0, warnings: [] });
  }
  expect(searched).toBe(false);
});

test("remove sobreposição no mesmo arquivo e formata o bloco", async () => {
  const hits = [
    hit({ id: 1, start: 1, end: 10 }),
    hit({ id: 2, start: 8, end: 20 }),
    hit({ id: 3, start: 11, end: 20 }),
  ];
  const context = await assembleContext({
    query: "parse config",
    budgetTokens: 1000,
    search: searchReturning(hits),
  });

  expect(context.references.map((r) => `${r.startLine}-${r.endLine}`)).toEqual(["1-10", "11-20"]);
  expect(context.text).toContain(
    "### src/a.ts:1-10 (t1) [fts+vector]\n```typescript\ncorpo 1\n```",
  );
  expect(context.tokens).toBe(estimateTokens(context.text));
});

test("PDF mostra a página e trecho stale ganha aviso", async () => {
  const hits = [
    hit({ id: 1, path: "doc.pdf", start: 1, end: 1, page: 4, fileKind: "pdf" }),
    hit({ id: 2, path: "b.ts", start: 1, end: 2, stale: true }),
  ];
  const context = await assembleContext({
    query: "algo útil",
    budgetTokens: 1000,
    search: searchReturning(hits),
  });

  expect(context.text).toContain("### doc.pdf página 4 (t1)");
  expect(context.text).toContain(`${STALE_NOTICE}\n\`\`\`typescript`);
  expect(context.references[1]?.isStale).toBe(true);
  expect(context.warnings.join(" ")).toContain("b.ts");
});

test("para no orçamento e avisa o que omitiu", async () => {
  const big = "linha de texto razoavelmente longa para gastar orçamento\n".repeat(20);
  const hits = [1, 2, 3, 4].map((id) =>
    hit({ id, start: id * 100, end: id * 100 + 20, text: big }),
  );
  const budget = 400;
  const context = await assembleContext({
    query: "consulta útil",
    budgetTokens: budget,
    search: searchReturning(hits),
  });

  expect(context.tokens).toBeLessThanOrEqual(budget);
  expect(context.references.length).toBeLessThan(4);
  expect(context.warnings.some((w) => w.includes("Orçamento"))).toBe(true);
});

test("cerca de código maior que as crases do trecho", async () => {
  const context = await assembleContext({
    query: "consulta útil",
    budgetTokens: 1000,
    search: searchReturning([hit({ id: 1, start: 1, end: 2, text: "```js\nx\n```" })]),
  });
  expect(context.text).toContain("````typescript\n```js");
});
