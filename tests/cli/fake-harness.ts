import type { AgentDefinition } from "../../src/agents/types.ts";
import { createEventBus } from "../../src/events/bus.ts";
import type { Harness, HarnessStatus, PermissionEntry } from "../../src/harness/types.ts";
import { emptyUsageTotals, type UsageTotals } from "../../src/harness/usage-totals.ts";
import type { PermissionDecision } from "../../src/permissions/policy.ts";

export type FakeHarness = Harness & {
  calls: string[];
  /** Quantas vezes a tela avisou digitação (acorda o modelo). */
  activityCount: () => number;
  setBusy: (isBusy: boolean) => void;
  setUsage: (totals: UsageTotals) => void;
  agents: AgentDefinition[];
  agentWarnings: string[];
  permissions: PermissionEntry[];
};

export function createFakeHarness(): FakeHarness {
  const bus = createEventBus();
  const calls: string[] = [];
  let isBusy = false;
  let activity = 0;
  let usage = emptyUsageTotals();
  const agents: AgentDefinition[] = [];
  const agentWarnings: string[] = [];
  const permissions: PermissionEntry[] = [
    { tool: "read_file", risk: "read", decision: "allow", isDefault: true },
    { tool: "write_file", risk: "write", decision: "ask", isDefault: true },
  ];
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
    activityCount: () => activity,
    agents,
    agentWarnings,
    permissions,
    setUsage: (value: UsageTotals) => {
      usage = value;
    },
    setBusy: (value) => {
      isBusy = value;
    },
    sendUserMessage: async (text) => {
      calls.push(`send:${text}`);
      bus.emit({ type: "user.message", text });
    },
    cancelTurn: () => calls.push("cancel"),
    notifyUserActivity: () => {
      activity += 1;
    },
    resolveApproval: (id, decision) => calls.push(`approval:${id}:${decision}`),
    toolContextBase: () => ({
      workspaceRoot: "/tmp/ws",
      readRoots: [],
      requestApproval: async () => false,
    }),
    newSession: () => calls.push("new"),
    resumeSession: (id) => calls.push(`resume:${id}`),
    listSessions: () => [],
    selectProvider: (choice) => calls.push(`provider:${choice}`),
    getStatus: status,
    getUsageTotals: () => usage,
    getMcpServers: () => [],
    getContextStats: () => null,
    getLastContext: () => null,
    reindexWorkspace: async () => {
      calls.push("reindex");
    },
    listMemories: () => [],
    addMemory: () => null,
    setMemoryStatus: () => null,
    editMemory: () => null,
    forgetMemory: () => false,
    compactHistory: () => calls.push("compact"),
    listAgents: () => agents,
    getAgentWarnings: () => agentWarnings,
    getPermissions: () => permissions,
    setPermission: (tool: string, decision: PermissionDecision) => {
      calls.push(`permission:${tool}:${decision}`);
      const index = permissions.findIndex((entry) => entry.tool === tool);
      const entry = permissions[index];
      if (entry) permissions[index] = { ...entry, decision, isDefault: false };
    },
    resetPermissions: (tool) => calls.push(`reset:${tool ?? "*"}`),
    shutdown: async () => {
      calls.push("shutdown");
    },
  };
}
