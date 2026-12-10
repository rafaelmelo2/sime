import { Box, Static, Text, useApp, useInput } from "ink";
import { type ReactNode, useEffect, useReducer, useRef, useState } from "react";
import packageJson from "../../package.json" with { type: "json" };
import type { ApprovalDecision } from "../harness/approvals.ts";
import type { Harness } from "../harness/types.ts";
import { formatPlan } from "./agent-format.ts";
import { executeCommand, isCommand } from "./commands.ts";
import { totalCostUsd } from "./cost-format.ts";
import { HistoryItem, PendingToolLine, PlanText } from "./history-item.tsx";
import { InputLine } from "./input-line.tsx";
import { createScreenState, reduceScreen } from "./screen-state.ts";
import { Spinner } from "./spinner.tsx";
import { buildStatusSegments } from "./status-format.ts";
import { truncate } from "./tool-format.ts";

const APPROVAL_KEYS: Readonly<Record<string, ApprovalDecision>> = {
  s: "once",
  y: "once",
  a: "always",
  n: "deny",
};

const VERSION = packageJson.version;
const SUMMARY_MAX_LENGTH = 200;

function headerFields(status: { workspace: string; modelId: string }) {
  return { workspace: status.workspace, modelId: status.modelId };
}

export function App({ harness }: { harness: Harness }): ReactNode {
  const { exit } = useApp();
  const [screen, dispatch] = useReducer(reduceScreen, undefined, createScreenState);
  const [status, setStatus] = useState(() => harness.getStatus());
  const exitArmed = useRef(false);

  useEffect(() => {
    dispatch({ kind: "header", ...headerFields(harness.getStatus()) });
    return harness.bus.onAny((event) => {
      dispatch({ kind: "event", event });
      const fresh = harness.getStatus();
      setStatus(fresh);
      if (event.type.startsWith("session.")) dispatch({ kind: "header", ...headerFields(fresh) });
    });
  }, [harness]);

  async function quit(): Promise<void> {
    await harness.shutdown();
    exit();
  }

  function submit(line: string): void {
    if (!isCommand(line)) return void sendMessage(line);
    const result = executeCommand(line, harness);
    if (result.kind === "exit") return void quit();
    if (result.kind === "reply") dispatch({ kind: "notice", text: result.text });
    setStatus(harness.getStatus());
  }

  async function sendMessage(text: string): Promise<void> {
    try {
      await harness.sendUserMessage(text);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      dispatch({ kind: "event", event: { type: "turn.failed", message } });
    }
    setStatus(harness.getStatus());
  }

  useInput((input, key) => {
    const isCtrlC = key.ctrl && input === "c";
    if (isCtrlC) return handleCtrlC();
    exitArmed.current = false;
    if (key.ctrl && input === "o") return dispatch({ kind: "toggle-output" });
    if (key.escape && status.isBusy) return harness.cancelTurn();
    if (screen.approval) answerApproval(screen.approval.approvalId, input);
  });

  function handleCtrlC(): void {
    if (exitArmed.current) return void quit();
    exitArmed.current = true;
    dispatch({ kind: "notice", text: "Pressione Ctrl+C de novo para sair." });
  }

  function answerApproval(approvalId: string, input: string): void {
    const decision = APPROVAL_KEYS[input.toLowerCase()];
    if (decision) harness.resolveApproval(approvalId, decision);
  }

  return (
    <Box flexDirection="column">
      <Static key={screen.epoch} items={[...screen.history]}>
        {(item) => <HistoryItem key={item.id} item={item} version={VERSION} />}
      </Static>
      {screen.pendingTools.map((pending) => (
        <PendingToolLine key={pending.callId} pending={pending} />
      ))}
      {screen.plan && <PlanText text={formatPlan(screen.plan)} />}
      {screen.streaming !== "" && (
        <Box marginTop={1} paddingLeft={2}>
          <Text>{screen.streaming}</Text>
        </Box>
      )}
      {screen.approval && (
        <ApprovalPrompt tool={screen.approval.tool} summary={screen.approval.summary} />
      )}
      <InputLine isActive={screen.approval === null} onSubmit={submit} />
      <StatusBar
        isBusy={status.isBusy}
        text={buildStatusSegments({
          provider: status.provider,
          modelId: status.modelId,
          costUsd: totalCostUsd(harness.getUsageTotals()),
          indexProgress: screen.indexProgress,
          expandOutput: screen.expandOutput,
        }).join(" · ")}
      />
    </Box>
  );
}

function StatusBar({ isBusy, text }: { isBusy: boolean; text: string }): ReactNode {
  return (
    <Box paddingX={1} gap={1}>
      {isBusy && <Spinner label="Trabalhando…" />}
      <Text dimColor>{text}</Text>
    </Box>
  );
}

function ApprovalPrompt({ tool, summary }: { tool: string; summary: string }): ReactNode {
  return (
    <Box flexDirection="column" borderStyle="round" borderColor="yellow" paddingX={1}>
      <Text color="yellow" bold>
        {`⚠ Aprovar ${tool}?`}
      </Text>
      <Text>{truncate(summary, SUMMARY_MAX_LENGTH)}</Text>
      <Text dimColor>s uma vez · a sempre neste projeto · n negar</Text>
    </Box>
  );
}
