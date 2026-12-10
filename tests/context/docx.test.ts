import { expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { discoverFiles } from "../../src/context/discovery.ts";
import { extractDocx, extractDocxText } from "../../src/context/docx-extract.ts";
import { DOCUMENT_WRITE_TOOLS } from "../../src/tools/document-write-tools.ts";
import { buildDocx } from "../../src/tools/docx-document.ts";
import { readFileTool } from "../../src/tools/read-file.ts";
import { createToolRegistry } from "../../src/tools/registry.ts";
import { makeContext, makeWorkspace } from "../helpers.ts";

const BLOCKS = [
  { type: "heading" as const, text: "Relatório mensal", level: 1 },
  { type: "paragraph" as const, text: "Vendas subiram 12% em novembro." },
  { type: "list" as const, items: ["Primeiro passo", "Segundo passo"], ordered: true },
  { type: "list" as const, items: ["Item solto"] },
  { type: "table" as const, headers: ["Produto", "Total"], rows: [["Café", "R$ 1.200"]] },
];

test("DOCX gerado volta como texto: título, parágrafo, listas e tabela", async () => {
  const text = await extractDocxText(await buildDocx(BLOCKS));
  for (const piece of [
    "Relatório mensal",
    "Vendas subiram 12%",
    "Segundo passo",
    "Item solto",
    "Café",
    "R$ 1.200",
  ]) {
    expect(text).toContain(piece);
  }
  expect(text).not.toContain("<");
});

test("DOCX ilegível vira erro claro", async () => {
  await expect(extractDocxText(new TextEncoder().encode("texto"))).rejects.toThrow("DOCX ilegível");
});

test("Context Engine descobre .docx e extrai em trechos", async () => {
  const root = makeWorkspace();
  writeFileSync(join(root, "contrato.docx"), await buildDocx(BLOCKS));
  const files = await discoverFiles(root);
  expect(files.map((file) => [file.path, file.kind])).toEqual([["contrato.docx", "docx"]]);
  const extracted = await extractDocx(await buildDocx(BLOCKS));
  expect(extracted.chunks.length).toBeGreaterThan(0);
  expect(extracted.chunks[0]?.text).toContain("Relatório mensal");
});

test("write_docx pede aprovação e read_file lê o .docx criado", async () => {
  const registry = createToolRegistry([readFileTool, ...DOCUMENT_WRITE_TOOLS]);
  const root = makeWorkspace();
  expect(registry.risks().find((entry) => entry.tool === "write_docx")?.risk).toBe("write");
  const denied = await registry.execute(
    "write_docx",
    { path: "r.docx", blocks: BLOCKS },
    makeContext(root, false),
  );
  expect(denied.ok).toBe(false);
  const written = await registry.execute(
    "write_docx",
    { path: "r.docx", blocks: BLOCKS },
    makeContext(root),
  );
  expect(written.ok).toBe(true);
  const read = await registry.execute("read_file", { path: "r.docx" }, makeContext(root));
  expect(read.ok).toBe(true);
  expect(read.output).toContain("1\tRelatório mensal");
});
