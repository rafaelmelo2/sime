import { expect, test } from "bun:test";
import { render } from "ink-testing-library";
import { type ChatBoot, ChatRoot } from "../../src/cli/chat-root.tsx";
import { createFakeHarness } from "./fake-harness.ts";

const settle = () => Bun.sleep(50);

test("a tela abre antes do modelo; o que se digita continua na entrada", async () => {
  const harness = createFakeHarness();
  let ready: (boot: ChatBoot) => void = () => {};
  const start = () =>
    new Promise<ChatBoot>((resolve) => {
      ready = resolve;
    });
  const app = render(<ChatRoot start={start} />);
  await settle();
  expect(app.lastFrame()).toContain("Iniciando o modelo e o índice");
  app.stdin.write("oi");
  await settle();
  ready({
    harness,
    initialEvents: [{ type: "model.loaded", modelId: "modelo-x", contextTokens: 1 }],
  });
  await settle();
  expect(app.lastFrame()).toContain("local · modelo-x · pronto");
  expect(app.lastFrame()).toContain("› oi");
  app.stdin.write("\r");
  await settle();
  expect(harness.calls).toEqual(["send:oi"]);
  app.unmount();
});

test("Ctrl+C duas vezes enquanto abre espera a abertura, desliga o harness e sai", async () => {
  const harness = createFakeHarness();
  let ready: (boot: ChatBoot) => void = () => {};
  const start = () =>
    new Promise<ChatBoot>((resolve) => {
      ready = resolve;
    });
  const app = render(<ChatRoot start={start} />);
  await settle();
  app.stdin.write("\x03");
  await settle();
  expect(app.lastFrame()).toContain("Ctrl+C de novo para sair");
  app.stdin.write("\x03");
  await settle();
  expect(app.lastFrame()).toContain("Encerrando");
  ready({ harness, initialEvents: [] });
  await settle();
  expect(harness.calls).toEqual(["shutdown"]);
  app.unmount();
});

test("Enter durante a abertura põe na fila e a mensagem sai quando abre", async () => {
  const harness = createFakeHarness();
  let ready: (boot: ChatBoot) => void = () => {};
  const start = () =>
    new Promise<ChatBoot>((resolve) => {
      ready = resolve;
    });
  const app = render(<ChatRoot start={start} />);
  await settle();
  app.stdin.write("primeira\r");
  await settle();
  expect(app.lastFrame()).toContain("primeira  na fila");
  ready({ harness, initialEvents: [] });
  await settle();
  expect(harness.calls).toEqual(["send:primeira"]);
  app.unmount();
});
