import { expect, test } from "bun:test";
import { createShutdown } from "../../src/app/exit-signals.ts";

test("model.unloaded da saída não grava na sessão já fechada", async () => {
  const steps: string[] = [];
  let closed = false;
  const store = {
    append: (event: string) => {
      if (closed) throw new Error("Database has closed");
      steps.push(`gravou:${event}`);
    },
  };
  let emit = (event: string) => store.append(event);
  const stop = createShutdown({
    closeInstance: () => steps.push("lease"),
    handOffServers: () => {
      steps.push("entrega");
      return "failed";
    },
    detach: () => steps.push("solta"),
    silenceEvents: () => {
      emit = () => {};
    },
    cleanups: [
      () => {
        closed = true;
        steps.push("fechou sessão");
      },
    ],
    releaseModels: async () => {
      emit("model.unloaded");
      steps.push("soltou modelo");
    },
  });
  await stop();
  await stop();
  expect(steps).toEqual(["lease", "entrega", "solta", "fechou sessão", "soltou modelo"]);
});
