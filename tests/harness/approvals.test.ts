import { expect, test } from "bun:test";
import { createEventBus } from "../../src/events/bus.ts";
import { createApprovalBroker } from "../../src/harness/approvals.ts";

test("aprovação resolvida dentro do próprio listener não se perde", async () => {
  const bus = createEventBus();
  const broker = createApprovalBroker(bus);
  bus.on("approval.requested", (event) => broker.resolve(event.approvalId, "once"));

  const approved = await broker.request({ tool: "write_file", summary: "Criar a.txt" });

  expect(approved).toBe(true);
});

test("always aprova e avisa qual ferramenta virou allow; deny nega", async () => {
  const bus = createEventBus();
  const always: string[] = [];
  const broker = createApprovalBroker(bus, (tool) => always.push(tool));
  bus.on("approval.requested", (event) =>
    broker.resolve(event.approvalId, event.tool === "write_file" ? "always" : "deny"),
  );

  expect(await broker.request({ tool: "write_file", summary: "a" })).toBe(true);
  expect(await broker.request({ tool: "run_command", summary: "b" })).toBe(false);
  expect(always).toEqual(["write_file"]);
});
