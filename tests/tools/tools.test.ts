import { describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createDefaultToolRegistry } from "../../src/tools/index.ts";
import { MAX_READ_LINES } from "../../src/tools/limits.ts";
import { formatFileWindow } from "../../src/tools/read-file.ts";
import { makeContext, makeWorkspace } from "../helpers.ts";

const registry = createDefaultToolRegistry();

describe("registry", () => {
  test("specs trazem JSON Schema sem $schema", () => {
    const spec = registry.specs().find((tool) => tool.name === "read_file");
    expect(spec?.inputSchema.type).toBe("object");
    expect(spec?.inputSchema).not.toHaveProperty("$schema");
  });

  test("entrada inválida e ferramenta desconhecida voltam ok:false legível", async () => {
    const context = makeContext(makeWorkspace());
    const invalid = await registry.execute("read_file", { path: 3 }, context);
    expect(invalid.ok).toBe(false);
    expect(invalid.output).toContain("path");
    expect((await registry.execute("nada", {}, context)).output).toContain("desconhecida");
  });

  test("exceção da ferramenta vira ok:false", async () => {
    const outcome = await registry.execute(
      "read_file",
      { path: "nao-existe.txt" },
      makeContext(makeWorkspace()),
    );
    expect(outcome.ok).toBe(false);
  });

  test("escrita negada não altera o disco", async () => {
    const root = makeWorkspace();
    const outcome = await registry.execute(
      "write_file",
      { path: "a.txt", content: "x" },
      makeContext(root, false),
    );
    expect(outcome).toEqual({ ok: false, output: "O usuário negou a execução de write_file." });
    expect(await Bun.file(join(root, "a.txt")).exists()).toBe(false);
  });

  test("aprovação de escrita mostra caminho, tamanho e as primeiras linhas", async () => {
    const root = makeWorkspace();
    const asked: string[] = [];
    const content = Array.from({ length: 9 }, (_, index) => `linha ${index + 1}`).join("\n");
    await registry.execute(
      "write_file",
      { path: "notas.md", content },
      {
        ...makeContext(root),
        requestApproval: async (request) => {
          asked.push(request.summary);
          return false;
        },
      },
    );
    const [summary = ""] = asked;
    expect(summary.split("\n")).toEqual([
      `Criar ${join(root, "notas.md")} (${content.length} bytes)`,
      "│ linha 1",
      "│ linha 2",
      "│ linha 3",
      "│ linha 4",
      "│ linha 5",
      "│ linha 6",
      "… (+3 linhas)",
    ]);
  });
});

describe("read_file", () => {
  test("numera linhas e avisa o corte", () => {
    const content = Array.from({ length: MAX_READ_LINES + 5 }, (_, i) => `l${i + 1}`).join("\n");
    const output = formatFileWindow(content);
    expect(output.startsWith("1\tl1\n")).toBe(true);
    expect(output).toContain(`use offset=${MAX_READ_LINES + 1}`);
  });

  test("offset e limit", async () => {
    const root = makeWorkspace();
    writeFileSync(join(root, "f.txt"), "a\nb\nc\nd\n");
    const outcome = await registry.execute(
      "read_file",
      { path: "f.txt", offset: 2, limit: 2 },
      makeContext(root),
    );
    expect(outcome.output).toContain("2\tb\n3\tc");
    expect(outcome.output).toContain("use offset=4");
  });
});

describe("list_dir e search_text", () => {
  test("ignora node_modules e .env, e busca com glob", async () => {
    const root = makeWorkspace();
    mkdirSync(join(root, "node_modules"));
    mkdirSync(join(root, "src"));
    writeFileSync(join(root, "src/a.ts"), "const alvo = 1;\n");
    writeFileSync(join(root, "src/b.md"), "alvo\n");
    writeFileSync(join(root, ".env"), "alvo=segredo\n");
    const context = makeContext(root);
    const listing = await registry.execute("list_dir", { path: ".", depth: 2 }, context);
    expect(listing.output).toContain("src/");
    expect(listing.output).not.toContain("node_modules");
    expect(listing.output).not.toContain(".env");
    const search = await registry.execute(
      "search_text",
      { pattern: "alvo", glob: "*.ts" },
      context,
    );
    expect(search.output).toBe("src/a.ts:1: const alvo = 1;");
    const all = await registry.execute("search_text", { pattern: "alvo" }, context);
    expect(all.output).not.toContain("segredo");
  });

  test("regex inválida é erro legível", async () => {
    const outcome = await registry.execute(
      "search_text",
      { pattern: "(" },
      makeContext(makeWorkspace()),
    );
    expect(outcome.ok).toBe(false);
  });
});

describe("write_file e edit_file", () => {
  test("cria, edita uma ocorrência e recusa ambiguidade", async () => {
    const root = makeWorkspace();
    const approvals: string[] = [];
    const context = {
      ...makeContext(root),
      requestApproval: async (r: { summary: string }) => {
        approvals.push(r.summary);
        return true;
      },
    };
    await registry.execute("write_file", { path: "d/x.txt", content: "um\ndois\num\n" }, context);
    expect(approvals[0]).toContain("Criar");
    const ambiguous = await registry.execute(
      "edit_file",
      { path: "d/x.txt", old_text: "um", new_text: "1" },
      context,
    );
    expect(ambiguous.output).toContain("ocorre 2");
    const edited = await registry.execute(
      "edit_file",
      { path: "d/x.txt", old_text: "dois", new_text: "2 $&" },
      context,
    );
    expect(edited.ok).toBe(true);
    expect(readFileSync(join(root, "d/x.txt"), "utf8")).toBe("um\n2 $&\num\n");
    expect(approvals[2]).toContain("- dois\n+ 2 $&");
  });

  test("escrita fora do workspace falha", async () => {
    const outcome = await registry.execute(
      "write_file",
      { path: "../x.txt", content: "x" },
      makeContext(makeWorkspace()),
    );
    expect(outcome.ok).toBe(false);
    expect(outcome.output).toContain("fora das raízes");
  });
});

describe("run_command", () => {
  test("roda no workspace e reporta código de saída", async () => {
    const root = makeWorkspace();
    const ok = await registry.execute(
      "run_command",
      { command: "pwd; echo erro >&2" },
      makeContext(root),
    );
    expect(ok.ok).toBe(true);
    expect(ok.output).toContain(root);
    expect(ok.output).toContain("erro");
    const fail = await registry.execute("run_command", { command: "exit 3" }, makeContext(root));
    expect(fail).toMatchObject({ ok: false });
    expect(fail.output).toContain("Código de saída: 3");
  });

  test("timeout e abort matam o processo", async () => {
    const root = makeWorkspace();
    const slow = await registry.execute(
      "run_command",
      { command: "sleep 30", timeout_seconds: 1 },
      makeContext(root),
    );
    expect(slow.output).toContain("Tempo esgotado");
    const controller = new AbortController();
    const context = { ...makeContext(root), signal: controller.signal };
    const pending = registry.execute("run_command", { command: "sleep 30" }, context);
    setTimeout(() => controller.abort(), 100);
    expect((await pending).output).toContain("cancelado");
  });
});
