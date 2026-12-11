import { describe, expect, test } from "bun:test";
import { EMPTY_QUEUE, queueStep } from "../../src/cli/message-queue.ts";

describe("fila de mensagens", () => {
  test("ociosa: envia na hora; ocupada: guarda na ordem e solta uma por turno", () => {
    const first = queueStep(EMPTY_QUEUE, { kind: "submit", text: "um", isBusy: false });
    expect(first.send).toBe("um");
    const second = queueStep(first.state, { kind: "submit", text: "dois", isBusy: true });
    const third = queueStep(second.state, { kind: "submit", text: "três", isBusy: true });
    expect(second.send).toBeNull();
    expect(third.state.waiting).toEqual(["dois", "três"]);
    const afterOne = queueStep(third.state, { kind: "finished" });
    expect(afterOne.send).toBe("dois");
    expect(afterOne.state).toEqual({ sending: true, waiting: ["três"] });
    const afterTwo = queueStep(afterOne.state, { kind: "finished" });
    expect(afterTwo.send).toBe("três");
    const idle = queueStep(afterTwo.state, { kind: "finished" });
    expect(idle).toEqual({ state: EMPTY_QUEUE, send: null, recalled: null });
  });

  test("com algo na fila, mensagem nova entra atrás mesmo se o harness estiver livre", () => {
    const state = { sending: false, waiting: ["antes"] };
    const step = queueStep(state, { kind: "submit", text: "depois", isBusy: false });
    expect(step.send).toBeNull();
    expect(step.state.waiting).toEqual(["antes", "depois"]);
  });

  test("Esc devolve a fila para a entrada", () => {
    const state = { sending: true, waiting: ["a", "b"] };
    const step = queueStep(state, { kind: "recall" });
    expect(step.recalled).toBe("a b");
    expect(step.state).toEqual({ sending: true, waiting: [] });
    expect(queueStep(EMPTY_QUEUE, { kind: "recall" }).recalled).toBeNull();
  });
});
