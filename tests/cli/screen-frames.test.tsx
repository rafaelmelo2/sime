import { expect, test } from "bun:test";
import { render } from "ink-testing-library";
import { App } from "../../src/cli/App.tsx";
import { createFakeHarness } from "./fake-harness.ts";

const settle = () => Bun.sleep(60);

test("conversa completa renderiza os elementos novos", async () => {
  const harness = createFakeHarness();
  const app = render(<App harness={harness} />);
  await settle();
  const emit = (event: Parameters<typeof harness.bus.emit>[0]) => harness.bus.emit(event);
  emit({ type: "user.message", text: "Crie uma calculadora" });
  emit({
    type: "assistant.message",
    providerId: "p",
    text: "# Plano\n\nVou criar **calc.ts** com `soma`:\n\n```ts\nconst soma = (a, b) => a + b;\n```\n\n1. testar\n2. *revisar*",
  });
  emit({ type: "tool.called", callId: "1", tool: "read_file", input: { path: "src/calc.ts" } });
  emit({ type: "tool.completed", callId: "1", tool: "read_file", ok: true, output: "x" });
  emit({ type: "tool.called", callId: "2", tool: "run_command", input: { command: "bun test" } });
  emit({ type: "tool.completed", callId: "2", tool: "run_command", ok: false, output: "falhou" });
  emit({ type: "tool.called", callId: "3", tool: "search_text", input: { pattern: "soma" } });
  emit({
    type: "agent.started",
    runId: "r",
    agentId: "developer",
    task: "tentativa 1",
    depth: 1,
    providerId: "p",
  });
  emit({
    type: "tool.called",
    callId: "4",
    tool: "edit_file",
    input: { path: "calc.ts" },
    agentRunId: "r",
  });
  emit({
    type: "turn.failed",
    message:
      'llama 400: {"error":{"message":"prompt grande demais","type":"exceed_context_size_error"}}',
  });
  emit({
    type: "approval.requested",
    approvalId: "ap",
    tool: "run_command",
    summary: "rm -rf build",
  });
  harness.setBusy(true);
  emit({ type: "status", message: "ocupado" });
  await settle();
  const frame = app.lastFrame() ?? "";
  for (const text of [
    "sime",
    "Ler src/calc.ts",
    "✗ Executar bun test",
    "contextTokens",
    "n Não",
    "Aguardando sua aprovação",
    "Esc interrompe o turno",
    "│ ts\n",
  ]) {
    expect(frame).toContain(text.trim());
  }
  app.unmount();
});

test("Ctrl+O mostra a saída da ferramenta recuada e limitada", async () => {
  const harness = createFakeHarness();
  const app = render(<App harness={harness} />);
  await settle();
  app.stdin.write("\x0f");
  await settle();
  const output = Array.from({ length: 12 }, (_, line) => `linha ${line}`).join("\n");
  harness.bus.emit({
    type: "tool.called",
    callId: "1",
    tool: "run_command",
    input: { command: "ls" },
  });
  harness.bus.emit({ type: "tool.completed", callId: "1", tool: "run_command", ok: true, output });
  await settle();
  const frame = app.lastFrame() ?? "";
  expect(frame).toContain("linha 7");
  expect(frame).not.toContain("linha 8");
  expect(frame).toContain("+4 linhas");
  app.unmount();
});
