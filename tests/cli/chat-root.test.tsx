import { expect, test } from "bun:test";
import { render } from "ink-testing-library";
import { type ChatBoot, ChatRoot } from "../../src/cli/chat-root.tsx";
import { createFakeHarness } from "./fake-harness.ts";

const settle = () => Bun.sleep(50);

test("a tela abre antes do modelo; o que se digita espera e Enter só vale depois", async () => {
  const harness = createFakeHarness();
  let ready: (boot: ChatBoot) => void = () => {};
  const start = () =>
    new Promise<ChatBoot>((resolve) => {
      ready = resolve;
    });
  const app = render(<ChatRoot start={start} onAbort={() => {}} />);
  await settle();
  expect(app.lastFrame()).toContain("Iniciando o modelo e o índice");
  app.stdin.write("oi");
  await settle();
  app.stdin.write("\r");
  await settle();
  expect(harness.calls).toEqual([]);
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

test("Ctrl+C duas vezes enquanto abre encerra", async () => {
  let aborted = 0;
  const app = render(
    <ChatRoot start={() => new Promise<ChatBoot>(() => {})} onAbort={() => (aborted += 1)} />,
  );
  await settle();
  app.stdin.write("\x03");
  await settle();
  expect(app.lastFrame()).toContain("Ctrl+C de novo para sair");
  app.stdin.write("\x03");
  await settle();
  expect(aborted).toBe(1);
  app.unmount();
});
