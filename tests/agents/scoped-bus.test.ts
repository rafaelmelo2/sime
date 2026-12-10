import { expect, test } from "bun:test";
import { createScopedBus } from "../../src/agents/scoped-bus.ts";
import { createEventBus } from "../../src/events/bus.ts";
import type { SimeEvent } from "../../src/events/types.ts";

test("marca ferramentas com agentRunId, descarta conversa e repassa o resto", () => {
  const parent = createEventBus();
  const seen: SimeEvent[] = [];
  parent.onAny((event) => seen.push(event));
  const scoped = createScopedBus(parent, "run-1");
  scoped.emit({ type: "assistant.delta", text: "a" });
  scoped.emit({ type: "assistant.message", text: "a", providerId: "p" });
  scoped.emit({ type: "turn.cancelled" });
  scoped.emit({ type: "turn.failed", message: "x" });
  scoped.emit({ type: "tool.called", callId: "c", tool: "read_file", input: {} });
  scoped.emit({ type: "tool.completed", callId: "c", tool: "read_file", ok: true, output: "" });
  scoped.emit({ type: "approval.requested", approvalId: "a", tool: "t", summary: "s" });
  scoped.emit({ type: "status", message: "oi" });
  expect(seen.map((e) => e.type)).toEqual([
    "tool.called",
    "tool.completed",
    "approval.requested",
    "status",
  ]);
  expect(seen.slice(0, 2).every((e) => "agentRunId" in e && e.agentRunId === "run-1")).toBe(true);
});
