import { describe, expect, test } from "bun:test";
import { render } from "ink-testing-library";
import { App } from "../../src/cli/App.tsx";
import type { MouseEvent } from "../../src/cli/terminal/mouse.ts";
import type { MouseListener, MouseSource } from "../../src/cli/terminal/mouse-input.ts";
import { createFakeHarness } from "./fake-harness.ts";

const settle = () => Bun.sleep(50);

function fakeMouse(): MouseSource & {
  emit: (event: Partial<MouseEvent>) => void;
  paste: (text: string) => void;
} {
  const listeners = new Set<MouseListener>();
  const pastes = new Set<(text: string) => void>();
  return {
    onMouse: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    onPaste: (listener) => {
      pastes.add(listener);
      return () => pastes.delete(listener);
    },
    paste: (text) => {
      for (const listener of pastes) listener(text);
    },
    emit: (event) => {
      const full: MouseEvent = {
        action: "press",
        button: "left",
        x: 0,
        y: 0,
        shift: false,
        ...event,
      };
      for (const listener of listeners) listener(full);
    },
  };
}

describe("tela cheia", () => {
  test("a moldura cabe na janela: entrada e rodapé ficam no fim", async () => {
    const app = render(<App harness={createFakeHarness()} />);
    await settle();
    const lines = (app.lastFrame() ?? "").split("\n");
    expect(lines).toHaveLength(24);
    expect(lines.at(-3)).toContain("Pergunte ou peça algo…");
    expect(lines.at(-1)).toContain("local · modelo-x");
    app.unmount();
  });

  test("mensagem enviada durante o turno fica na fila e sai quando ele termina", async () => {
    const harness = createFakeHarness();
    const sent: string[] = [];
    let finish = () => {};
    const busy = {
      ...harness,
      sendUserMessage: async (text: string) => {
        sent.push(text);
        harness.bus.emit({ type: "user.message", text });
        await new Promise<void>((resolve) => {
          finish = resolve;
        });
        harness.bus.emit({ type: "turn.activity", phase: "idle", message: "Pronto" });
      },
    };
    const app = render(<App harness={busy} />);
    await settle();
    app.stdin.write("primeira");
    await settle();
    app.stdin.write("\r");
    await settle();
    app.stdin.write("segunda");
    await settle();
    app.stdin.write("\r");
    await settle();
    expect(sent).toEqual(["primeira"]);
    expect(app.lastFrame()).toContain("segunda  na fila");
    expect(app.lastFrame()).toContain("Pensando · ");
    finish();
    await settle();
    expect(sent).toEqual(["primeira", "segunda"]);
    expect(app.lastFrame()).not.toContain("segunda  na fila");
    finish();
    app.unmount();
  });

  test("arrastar seleciona, soltar copia o texto lógico e avisa no rodapé", async () => {
    const harness = createFakeHarness();
    const mouse = fakeMouse();
    const copied: string[] = [];
    const app = render(<App harness={harness} mouse={mouse} copy={(text) => copied.push(text)} />);
    await settle();
    const answer = "Resposta longa ".repeat(12).trim();
    harness.bus.emit({ type: "assistant.message", providerId: "p", text: answer });
    await settle();
    const lines = (app.lastFrame() ?? "").split("\n");
    const first = lines.findIndex((line) => line.includes("Resposta longa"));
    const last = lines.findLastIndex((line) => line.includes("Resposta"));
    expect(last).toBeGreaterThan(first);
    mouse.emit({ action: "press", x: 0, y: first });
    mouse.emit({ action: "drag", x: 99, y: last });
    mouse.emit({ action: "release", x: 99, y: last });
    await settle();
    expect(copied).toEqual([answer]);
    expect(app.lastFrame()).toContain("Copiado!");
    app.unmount();
  });

  test("roda e PgUp rolam; End volta ao fim e o rodapé diz quanto falta", async () => {
    const harness = createFakeHarness();
    const mouse = fakeMouse();
    const app = render(<App harness={harness} mouse={mouse} />);
    await settle();
    for (let index = 0; index < 30; index += 1) {
      harness.bus.emit({ type: "assistant.message", providerId: "p", text: `linha ${index}` });
    }
    await settle();
    expect(app.lastFrame()).toContain("linha 29");
    mouse.emit({ action: "wheel-up", y: 3 });
    await settle();
    expect(app.lastFrame()).toContain("linhas abaixo");
    app.stdin.write("\x1b[5~");
    await settle();
    expect(app.lastFrame()).not.toContain("linha 29");
    harness.bus.emit({ type: "assistant.message", providerId: "p", text: "linha nova" });
    await settle();
    expect(app.lastFrame()).not.toContain("linha nova");
    app.stdin.write("\x1b[F");
    await settle();
    expect(app.lastFrame()).toContain("linha nova");
    app.unmount();
  });

  test("Ctrl+C uma vez avisa no rodapé, sem gravar no histórico", async () => {
    const harness = createFakeHarness();
    const app = render(<App harness={harness} />);
    await settle();
    app.stdin.write("\x03");
    await settle();
    expect(app.lastFrame()).toContain("Ctrl+C de novo para sair");
    app.stdin.write("\x03");
    await settle();
    expect(harness.calls).toContain("shutdown");
    app.unmount();
  });

  test("model.loaded não vira linha na conversa; o rodapé mostra o estado", async () => {
    const harness = createFakeHarness();
    const app = render(<App harness={harness} />);
    await settle();
    harness.bus.emit({ type: "model.loaded", modelId: "modelo-x", contextTokens: 8192 });
    await settle();
    expect(app.lastFrame()).not.toContain("Modelo carregado");
    expect(app.lastFrame()).toContain("local · modelo-x · pronto");
    harness.bus.emit({ type: "model.unloaded", modelId: "modelo-x" });
    await settle();
    expect(app.lastFrame()).toContain("Modelo em repouso, acorda quando você digitar");
    app.unmount();
  });

  test("Ctrl+C com seleção copia e não arma a saída; com a saída armada, 'Copiado!' não apaga o aviso", async () => {
    const harness = createFakeHarness();
    const mouse = fakeMouse();
    const copied: string[] = [];
    const app = render(<App harness={harness} mouse={mouse} copy={(text) => copied.push(text)} />);
    await settle();
    harness.bus.emit({ type: "assistant.message", providerId: "p", text: "texto para copiar" });
    await settle();
    const row = (app.lastFrame() ?? "")
      .split("\n")
      .findIndex((line) => line.includes("texto para"));
    // Seleção feita sem soltar o botão ainda não copiou; Ctrl+C copia.
    mouse.emit({ action: "press", x: 2, y: row });
    mouse.emit({ action: "drag", x: 6, y: row });
    await settle();
    app.stdin.write("\x03");
    await settle();
    expect(copied).toEqual(["texto"]);
    expect(app.lastFrame()).toContain("Copiado!");
    expect(app.lastFrame()).not.toContain("Ctrl+C de novo para sair");
    app.stdin.write("\x03");
    await settle();
    expect(harness.calls).not.toContain("shutdown");
    expect(app.lastFrame()).toContain("Ctrl+C de novo para sair");
    mouse.emit({ action: "press", x: 2, y: row });
    mouse.emit({ action: "drag", x: 6, y: row });
    mouse.emit({ action: "release", x: 6, y: row });
    await settle();
    expect(copied).toHaveLength(2);
    expect(app.lastFrame()).toContain("Ctrl+C de novo para sair");
    app.unmount();
  });

  test("só digitação acorda o modelo; Esc, Ctrl+C e rolagem não", async () => {
    const harness = createFakeHarness();
    const app = render(<App harness={harness} />);
    await settle();
    for (const key of ["\x1b", "\x03", "\x1b[5~", "\x0f"]) {
      app.stdin.write(key);
      await settle();
    }
    expect(harness.activityCount()).toBe(0);
    app.stdin.write("o");
    await settle();
    expect(harness.activityCount()).toBe(1);
    app.unmount();
  });

  test("colado (entre os marcadores) mantém as quebras e não envia; Enter depois envia", async () => {
    const harness = createFakeHarness();
    const mouse = fakeMouse();
    const app = render(<App harness={harness} mouse={mouse} />);
    await settle();
    mouse.paste("linha um\r\nlinha dois");
    await settle();
    expect(harness.calls).toEqual([]);
    expect(app.lastFrame()).toContain("› linha um");
    app.stdin.write("\r");
    await settle();
    expect(harness.calls).toEqual(["send:linha um\nlinha dois"]);
    app.unmount();
  });

  test("digitado com Enter no mesmo pedaço envia (fora do colar, Enter é Enter)", async () => {
    const harness = createFakeHarness();
    const app = render(<App harness={harness} />);
    await settle();
    app.stdin.write("oi\r");
    await settle();
    expect(harness.calls).toEqual(["send:oi"]);
    app.unmount();
  });

  test("rajada de controles: 6 Backspaces num pedaço apagam 6; Ctrl+O duplo não vira texto", async () => {
    const harness = createFakeHarness();
    const app = render(<App harness={harness} />);
    await settle();
    app.stdin.write("abcdefghij");
    await settle();
    app.stdin.write("\x7f\x7f\x7f\x7f\x7f\x7f");
    await settle();
    expect(app.lastFrame()).toMatch(/› abcd\s*\n/);
    app.stdin.write("\x7f\x7f\x7f\x7f");
    await settle();
    const typing = harness.activityCount();
    app.stdin.write("\x0f\x0f");
    await settle();
    // Liga e desliga as saídas; nada entra na entrada e o modelo não acorda.
    expect(harness.activityCount()).toBe(typing);
    expect(app.lastFrame()).toContain("Pergunte ou peça algo…");
    expect(app.lastFrame()).toContain("Ctrl+O mostra saídas");
    app.stdin.write("\r");
    await settle();
    app.stdin.write(" \x01\x02\r");
    await settle();
    // Entrada só com espaço ou controle nunca vira mensagem.
    expect(harness.calls).toEqual([]);
    app.unmount();
  });

  test("cursor: ← e → andam, Backspace e Delete agem na posição, Home e End da linha", async () => {
    const harness = createFakeHarness();
    const app = render(<App harness={harness} />);
    await settle();
    app.stdin.write("acd");
    await settle();
    for (const key of ["\x1b[D", "\x1b[D"]) {
      app.stdin.write(key);
      await settle();
    }
    app.stdin.write("b");
    await settle();
    app.stdin.write("\x1b[H");
    await settle();
    app.stdin.write(">");
    await settle();
    app.stdin.write("\x1b[F");
    await settle();
    app.stdin.write("!");
    await settle();
    app.stdin.write("\x1b[D");
    await settle();
    app.stdin.write("\x04");
    await settle();
    app.stdin.write("\r");
    await settle();
    expect(harness.calls).toEqual(["send:>abcd"]);
    app.stdin.write("apagar isto");
    await settle();
    app.stdin.write("\x1b[D");
    await settle();
    app.stdin.write("\x15");
    await settle();
    // Ctrl+U apaga do cursor até o início; o que estava depois do cursor fica.
    expect(app.lastFrame()).toMatch(/› o\s*\n/);
    app.unmount();
  });

  test("aprovação diz o que vai acontecer; recusa aparece como negado, não erro", async () => {
    const harness = createFakeHarness();
    const app = render(<App harness={harness} />);
    await settle();
    harness.bus.emit({
      type: "approval.requested",
      approvalId: "a1",
      tool: "write_file",
      summary: "Criar /ws/notas.md (120 bytes)",
    });
    await settle();
    expect(app.lastFrame()).toContain("Permitir que o sime crie ou sobrescreva um arquivo?");
    expect(app.lastFrame()).toContain("Criar /ws/notas.md (120 bytes)");
    harness.bus.emit({ type: "approval.resolved", approvalId: "a1", approved: false });
    harness.bus.emit({
      type: "tool.called",
      callId: "1",
      tool: "write_file",
      input: { path: "notas.md" },
    });
    harness.bus.emit({
      type: "tool.completed",
      callId: "1",
      tool: "write_file",
      ok: false,
      output: "O usuário negou a execução de write_file.",
    });
    await settle();
    expect(app.lastFrame()).toContain("(negado)");
    expect(app.lastFrame()).not.toContain("(erro)");
    app.unmount();
  });

  test("estado do modelo de antes da tela abrir chega ao rodapé; indexação vai ao rodapé", async () => {
    const harness = createFakeHarness();
    const initialEvents = [
      { type: "model.loaded", modelId: "modelo-x", contextTokens: 1, reason: "já carregado" },
    ] as const;
    const app = render(<App harness={harness} initialEvents={initialEvents} />);
    await settle();
    expect(app.lastFrame()).toContain("local · modelo-x · pronto");
    harness.bus.emit({
      type: "status",
      message:
        "Indexação concluída em 0.2s: 3 arquivos verificados, 0 atualizados, 0 removidos, 0 com falha.",
      transient: true,
    });
    await settle();
    const lines = (app.lastFrame() ?? "").split("\n");
    // O estado do modelo não é cortado pelo aviso; o aviso vai curto.
    expect(lines.at(-1)).toContain("local · modelo-x · pronto");
    expect(lines.at(-1)).toContain("Indexação concluída em 0.2s");
    expect(lines.at(-1)).not.toContain("verificados");
    expect(lines.slice(0, -1).join("\n")).not.toContain("Indexação concluída");
    app.unmount();
  });

  test("durante a aprovação a ferramenta pendente fica parada, sem spinner", async () => {
    const harness = createFakeHarness();
    const app = render(<App harness={harness} />);
    await settle();
    harness.bus.emit({
      type: "tool.called",
      callId: "1",
      tool: "write_file",
      input: { path: "a.md" },
    });
    harness.bus.emit({
      type: "approval.requested",
      approvalId: "a",
      tool: "write_file",
      summary: "Criar a.md",
    });
    await settle();
    expect(app.lastFrame()).toMatch(/◆ Escrever a\.md/);
    app.unmount();
  });
});
