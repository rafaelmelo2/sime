import { expect, test } from "bun:test";
import { createEventBus } from "../../src/events/bus.ts";
import { createApprovalBroker } from "../../src/harness/approvals.ts";

test("aprovação resolvida dentro do próprio listener não se perde", async () => {
  const bus = createEventBus();
  const broker = createApprovalBroker(bus);
  bus.on("approval.requested", (event) => broker.resolve(event.approvalId, true));

  const approved = await broker.request({ tool: "write_file", summary: "Criar a.txt" });

  expect(approved).toBe(true);
});
