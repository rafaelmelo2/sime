import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { render } from "ink-testing-library";
import { App } from "../../src/cli/App.tsx";
import { paletteMatches } from "../../src/cli/command-palette.ts";
import { planBindings } from "../../src/cli/terminal-setup.ts";
import { openSessionCatalog } from "../../src/sessions/session-catalog.ts";
import { createSqliteSessionStore } from "../../src/sessions/sqlite-store.ts";
import { createFakeHarness } from "./fake-harness.ts";

const settle = () => Bun.sleep(50);

function catalogWithSessions() {
  const db = join(mkdtempSync(join(tmpdir(), "sime-catalog-")), "sessions.db");
  const store = createSqliteSessionStore(db);
  const here = store.createSession("/ws");
  store.append(here.id, { type: "user.message", text: "Arruma o rodapé" });
  store.append(here.id, { type: "user.message", text: "E o cabeçalho" });
  const other = store.createSession("/outra/pasta");
  store.append(other.id, { type: "user.message", text: "Planilha de vendas" });
  store.createSession("/ws");
  store.close();
  return { catalog: openSessionCatalog(db), here, other };
}

describe("paleta do /", () => {
  test("filtra pelo que se digita e fecha nos argumentos", () => {
    expect(paletteMatches("/")?.length).toBeGreaterThan(10);
    expect(paletteMatches("/re")?.map((command) => command.name)).toEqual(["/resume"]);
    expect(paletteMatches("/resume 2")).toBeNull();
    expect(paletteMatches("oi")).toBeNull();
  });

  test("↓ escolhe, Tab completa, Enter roda, Esc fecha; a abertura sugere /", async () => {
    const harness = createFakeHarness();
    const app = render(<App harness={harness} />);
    await settle();
    expect(app.lastFrame()).toContain("/ comandos");
    expect(app.lastFrame()).not.toContain("/help");
    app.stdin.write("/");
    await settle();
    expect(app.lastFrame()).toContain("› /help");
    app.stdin.write("\x1b[B");
    await settle();
    expect(app.lastFrame()).toContain("› /new");
    app.stdin.write("\x1b");
    await settle();
    expect(app.lastFrame()).not.toContain("› /new");
    app.stdin.write("st");
    await settle();
    app.stdin.write("\t");
    await settle();
    expect(app.lastFrame()).toMatch(/› \/status\s/);
    app.stdin.write("\x15");
    await settle();
    app.stdin.write("/hel");
    await settle();
    app.stdin.write("\r");
    await settle();
    expect(app.lastFrame()).toContain("Comandos:");
    app.unmount();
  });
});

describe("retomar conversa", () => {
  test("catálogo: só conversas com mensagem, contagem, todas as pastas e id por prefixo", () => {
    const { catalog, here, other } = catalogWithSessions();
    const local = catalog.list("/ws", 10);
    expect(local.map((entry) => [entry.title, entry.messageCount])).toEqual([
      ["Arruma o rodapé", 2],
    ]);
    expect(catalog.list(null, 10).map((entry) => entry.id)).toEqual([other.id, here.id]);
    expect(catalog.find(here.id.slice(0, 8))).toMatchObject({
      kind: "found",
      entry: { id: here.id },
    });
    expect(catalog.find("zzzz")).toEqual({ kind: "missing" });
    expect(catalog.find("").kind).toBe("missing");
    catalog.close();
  });

  test("prefixo que serve para duas conversas é ambíguo", () => {
    const db = join(mkdtempSync(join(tmpdir(), "sime-catalog-")), "sessions.db");
    createSqliteSessionStore(db).close();
    const raw = new Database(db);
    for (const id of ["abc111", "abc222"]) {
      raw.run("INSERT INTO sessions VALUES (?, '/ws', '2026-01-01', '2026-01-01', 'oi')", [id]);
    }
    raw.close();
    const catalog = openSessionCatalog(db);
    const lookup = catalog.find("abc");
    expect(lookup.kind).toBe("ambiguous");
    expect(catalog.find("abc2")).toMatchObject({ kind: "found", entry: { id: "abc222" } });
    catalog.close();
  });

  test("/resume abre a escolha; Ctrl+A mostra todas as pastas; Enter retoma; Esc cancela", async () => {
    const { catalog, here, other } = catalogWithSessions();
    const harness = createFakeHarness();
    const app = render(<App harness={harness} catalog={catalog} />);
    await settle();
    app.stdin.write("/resume");
    await settle();
    app.stdin.write("\r");
    await settle();
    expect(app.lastFrame()).toContain("Retomar conversa · esta pasta");
    expect(app.lastFrame()).toContain("Arruma o rodapé");
    expect(app.lastFrame()).toContain("2 mensagens");
    expect(app.lastFrame()).not.toContain("Planilha de vendas");
    app.stdin.write("\x01");
    await settle();
    expect(app.lastFrame()).toContain("todas as pastas");
    expect(app.lastFrame()).toContain("/outra/pasta");
    // A primeira da lista de todas é de outra pasta: a tela explica como abrir.
    app.stdin.write("\r");
    await settle();
    expect(app.lastFrame()).toContain(`sime --resume ${other.id.slice(0, 8)}`);
    app.stdin.write("/resume\r");
    await settle();
    app.stdin.write("\r");
    await settle();
    expect(harness.calls).toContain(`resume:${here.id}`);
    app.stdin.write("/resume\r");
    await settle();
    app.stdin.write("\x1b");
    await settle();
    expect(app.lastFrame()).not.toContain("Retomar conversa");
    catalog.close();
    app.unmount();
  });

  test("abrir com um id retoma a conversa; abrir pedindo a escolha mostra a lista", async () => {
    const harness = createFakeHarness();
    const app = render(<App harness={harness} resumeId="abc-123" />);
    await settle();
    expect(harness.calls).toContain("resume:abc-123");
    app.unmount();
    const { catalog } = catalogWithSessions();
    const picker = render(<App harness={createFakeHarness()} catalog={catalog} openResumePicker />);
    await settle();
    expect(picker.lastFrame()).toContain("Retomar conversa");
    picker.unmount();
    catalog.close();
  });
});

describe("painel de agentes", () => {
  test("lista os subagentes rodando com o que fazem e some quando acabam", async () => {
    const harness = createFakeHarness();
    const app = render(<App harness={harness} />);
    await settle();
    harness.bus.emit({ type: "user.message", text: "revisa" });
    harness.bus.emit({
      type: "agent.started",
      runId: "r1",
      agentId: "revisor",
      task: "revisar o rodapé",
      depth: 1,
      providerId: "p",
    });
    harness.bus.emit({
      type: "tool.called",
      callId: "1",
      tool: "read_file",
      input: { path: "src/cli/App.tsx" },
      agentRunId: "r1",
    });
    await settle();
    const lines = (app.lastFrame() ?? "").split("\n");
    const panel = lines.findIndex((line) => line.includes("↳ revisor · Ler src/cli/App.tsx"));
    const footer = lines.length - 1;
    expect(panel).toBeGreaterThan(0);
    // Logo abaixo da linha de baixo da entrada, antes do rodapé.
    expect(panel).toBe(footer - 1);
    harness.bus.emit({
      type: "agent.completed",
      runId: "r1",
      agentId: "revisor",
      ok: true,
      summary: "",
    });
    await settle();
    expect(app.lastFrame()).not.toContain("↳ revisor · Ler");
    app.unmount();
  });
});

describe("sime terminal-setup", () => {
  test("acrescenta Shift+Enter e Ctrl+Enter sem tirar nada, respeita atalho do usuário e não duplica", () => {
    const settings = {
      actions: [],
      keybindings: [{ id: "Terminal.CopyToClipboard", keys: "ctrl+c" }],
      profiles: {},
    };
    const plan = planBindings(settings);
    expect(plan.added.map((binding) => binding.keys)).toEqual(["shift+enter", "ctrl+enter"]);
    expect(plan.settings.keybindings).toHaveLength(3);
    expect(plan.settings.actions).toContainEqual({
      command: { action: "sendInput", input: "\u001b[13;5u" },
      id: "User.sime.sendNow",
    });
    expect(planBindings(plan.settings).added).toEqual([]);
    const taken = planBindings({ ...settings, keybindings: [{ id: "x", keys: "Shift+Enter" }] });
    expect(taken.taken).toEqual(["shift+enter"]);
    expect(taken.added.map((binding) => binding.keys)).toEqual(["ctrl+enter"]);
  });
});
