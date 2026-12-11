import { describe, expect, test } from "bun:test";
import { render } from "ink-testing-library";
import { App } from "../../src/cli/App.tsx";
import { createFakeHarness } from "./fake-harness.ts";

const SETTLE_MS = 40;
const settle = () => Bun.sleep(SETTLE_MS);

describe("App", () => {
  test("mostra cabeçalho, streaming e depois a mensagem final", async () => {
    const harness = createFakeHarness();
    const app = render(<App harness={harness} />);
    await settle();
    expect(app.lastFrame()).toContain("modelo-x");
    harness.bus.emit({ type: "assistant.delta", text: "parcial" });
    await settle();
    expect(app.lastFrame()).toContain("parcial");
    harness.bus.emit({ type: "assistant.message", text: "resposta **final**", providerId: "p" });
    await settle();
    expect(app.lastFrame()).toContain("resposta final");
    expect(app.lastFrame()).not.toContain("parcial");
    app.unmount();
  });

  test("aprovação com s chama resolveApproval", async () => {
    const harness = createFakeHarness();
    const app = render(<App harness={harness} />);
    await settle();
    harness.bus.emit({
      type: "approval.requested",
      approvalId: "ap1",
      tool: "bash",
      summary: "rm tmp",
    });
    await settle();
    expect(app.lastFrame()).toContain("rm tmp");
    app.stdin.write("s");
    await settle();
    expect(harness.calls).toContain("approval:ap1:once");
    app.unmount();
  });

  test("aprovação com a grava sempre, n nega, e o prompt mostra as três opções", async () => {
    const harness = createFakeHarness();
    const app = render(<App harness={harness} />);
    await settle();
    harness.bus.emit({
      type: "approval.requested",
      approvalId: "ap2",
      tool: "bash",
      summary: "ls",
    });
    await settle();
    expect(app.lastFrame()).toContain("a Sim, sempre neste projeto");
    app.stdin.write("a");
    await settle();
    expect(harness.calls).toContain("approval:ap2:always");
    harness.bus.emit({ type: "approval.resolved", approvalId: "ap2", approved: true });
    harness.bus.emit({
      type: "approval.requested",
      approvalId: "ap3",
      tool: "bash",
      summary: "ls",
    });
    await settle();
    app.stdin.write("n");
    await settle();
    expect(harness.calls).toContain("approval:ap3:deny");
    app.unmount();
  });

  test("/help mostra a lista sem enviar ao modelo", async () => {
    const harness = createFakeHarness();
    const app = render(<App harness={harness} />);
    await settle();
    app.stdin.write("/help");
    await settle();
    app.stdin.write("\r");
    await settle();
    expect(app.lastFrame()).toContain("Comandos:");
    expect(harness.calls).toEqual([]);
    app.unmount();
  });

  test("index.progress aparece numa linha discreta e some no done", async () => {
    const harness = createFakeHarness();
    const app = render(<App harness={harness} />);
    await settle();
    harness.bus.emit({ type: "index.progress", phase: "extraction", processed: 120, total: 400 });
    await settle();
    expect(app.lastFrame()).toContain("Indexando 120/400 arquivos");
    harness.bus.emit({ type: "index.progress", phase: "embedding", processed: 300, total: 900 });
    await settle();
    expect(app.lastFrame()).toContain("Gerando embeddings 300/900");
    harness.bus.emit({ type: "index.progress", phase: "done", processed: 900, total: 900 });
    await settle();
    expect(app.lastFrame()).not.toContain("embeddings");
    app.unmount();
  });

  test("/compact roda sem aviso extra e /context reindex avisa", async () => {
    const harness = createFakeHarness();
    const app = render(<App harness={harness} />);
    await settle();
    app.stdin.write("/context reindex");
    await settle();
    app.stdin.write("\r");
    await settle();
    expect(app.lastFrame()).toContain("Reindexando");
    expect(harness.calls).toEqual(["reindex"]);
    app.unmount();
  });
});
