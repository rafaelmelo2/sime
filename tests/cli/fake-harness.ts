import { createEventBus } from "../../src/events/bus.ts";
import type { Harness, HarnessStatus } from "../../src/harness/types.ts";

export type FakeHarness = Harness & {
  calls: string[];
  setBusy: (isBusy: boolean) => void;
};

export function createFakeHarness(): FakeHarness {
  const bus = createEventBus();
  const calls: string[] = [];
  let isBusy = false;
  const status = (): HarnessStatus => ({
    sessionId: "sess-1",
    workspace: "/ws",
    provider: "local",
    modelId: "modelo-x",
    isBusy,
  });
  return {
    bus,
    calls,
    setBusy: (value) => {
      isBusy = value;
    },
    sendUserMessage: async (text) => {
      calls.push(`send:${text}`);
      bus.emit({ type: "user.message", text });
    },
    cancelTurn: () => calls.push("cancel"),
    resolveApproval: (id, approved) => calls.push(`approval:${id}:${approved}`),
    newSession: () => calls.push("new"),
    resumeSession: (id) => calls.push(`resume:${id}`),
    listSessions: () => [],
    selectProvider: (choice) => calls.push(`provider:${choice}`),
    getStatus: status,
    shutdown: async () => {
      calls.push("shutdown");
    },
  };
}
