import { Box, Static, Text, useApp, useInput } from "ink";
import { type ReactNode, useEffect, useReducer, useRef, useState } from "react";
import type { Harness, HarnessStatus } from "../harness/types.ts";
import { executeCommand, isCommand } from "./commands.ts";
import { HistoryItem, PendingToolLine } from "./history-item.tsx";
import { InputLine } from "./input-line.tsx";
import { createScreenState, formatIndexProgress, reduceScreen } from "./screen-state.ts";
import { Spinner } from "./spinner.tsx";

const APPROVE_KEYS: ReadonlySet<string> = new Set(["s", "y"]);
const DENY_KEYS: ReadonlySet<string> = new Set(["n"]);

function formatHeader(status: HarnessStatus): string {
  return `sime  ${status.workspace}  ${status.modelId}`;
}

export function App({ harness }: { harness: Harness }): ReactNode {
  const { exit } = useApp();
  const [screen, dispatch] = useReducer(reduceScreen, undefined, createScreenState);
  const [status, setStatus] = useState(() => harness.getStatus());
  const exitArmed = useRef(false);

  useEffect(() => {
    dispatch({ kind: "header", text: formatHeader(harness.getStatus()) });
    return harness.bus.onAny((event) => {
      dispatch({ kind: "event", event });
      const fresh = harness.getStatus();
      setStatus(fresh);
      if (event.type.startsWith("session."))
        dispatch({ kind: "header", text: formatHeader(fresh) });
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
    const key = input.toLowerCase();
    if (APPROVE_KEYS.has(key)) harness.resolveApproval(approvalId, true);
    else if (DENY_KEYS.has(key)) harness.resolveApproval(approvalId, false);
  }

  return (
    <Box flexDirection="column">
      <Static key={screen.epoch} items={[...screen.history]}>
        {(item) => <HistoryItem key={item.id} item={item} />}
      </Static>
      {screen.pendingTools.map((pending) => (
        <PendingToolLine key={pending.callId} pending={pending} />
      ))}
      {screen.streaming !== "" && <Text>{screen.streaming}</Text>}
      {screen.approval && (
        <ApprovalPrompt tool={screen.approval.tool} summary={screen.approval.summary} />
      )}
      {screen.indexProgress && <Text dimColor>{formatIndexProgress(screen.indexProgress)}</Text>}
      {status.isBusy && <Spinner label="Trabalhando... (Esc cancela)" />}
      <InputLine isActive={screen.approval === null} onSubmit={submit} />
      <Text dimColor>
        /help comandos · Ctrl+O saída das ferramentas{" "}
        {screen.expandOutput ? "(ligada)" : "(desligada)"}
      </Text>
    </Box>
  );
}

function ApprovalPrompt({ tool, summary }: { tool: string; summary: string }): ReactNode {
  return (
    <Box flexDirection="column" borderStyle="round" borderColor="yellow" paddingX={1}>
      <Text color="yellow">{`Aprovar ${tool}?`}</Text>
      <Text>{summary}</Text>
      <Text dimColor>s = sim · n = não</Text>
    </Box>
  );
}
