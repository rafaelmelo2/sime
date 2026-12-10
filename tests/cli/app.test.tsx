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
    expect(harness.calls).toContain("approval:ap1:true");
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
});
