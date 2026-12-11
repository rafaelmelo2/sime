import { Box, Text } from "ink";
import type { ReactNode } from "react";
import { formatErrorMessage } from "./error-format.ts";
import { Markdown } from "./markdown.tsx";
import type { PendingTool, ScreenItem } from "./screen-state.ts";
import { SpinnerGlyph } from "./spinner.tsx";
import { ACCENT_COLOR } from "./theme.ts";
import { truncate } from "./tool-format.ts";
import { useColumns } from "./use-columns.ts";

const OUTPUT_MAX_LINES = 8;
const OUTPUT_INDENT = 4;
const OUTPUT_PADDING = 8;

type ToolState = "running" | "ok" | "error";
type ToolLineProps = { label: string; state: ToolState; isNested: boolean };

function ToolIcon({ state }: { state: ToolState }): ReactNode {
  if (state === "running") return <SpinnerGlyph color="yellow" />;
  return state === "ok" ? <Text color="green">✓</Text> : <Text color="red">✗</Text>;
}

const STATE_TEXT: Readonly<Record<ToolState, string>> = {
  running: " (executando)",
  ok: "",
  error: " (erro)",
};

export function ToolLine({ label, state, isNested }: ToolLineProps): ReactNode {
  const columns = useColumns();
  return (
    <Box paddingLeft={isNested ? OUTPUT_INDENT : 2}>
      <ToolIcon state={state} />
      <Text> {truncate(label, columns - OUTPUT_PADDING)}</Text>
      <Text color={state === "error" ? "red" : undefined} dimColor={state === "running"}>
        {STATE_TEXT[state]}
      </Text>
    </Box>
  );
}

export function PendingToolLine({ pending }: { pending: PendingTool }): ReactNode {
  return <ToolLine label={pending.summary} state="running" isNested={pending.isNested} />;
}

function limitLines(output: string, maxWidth: number): string {
  const lines = output.split("\n");
  const shown = lines.slice(0, OUTPUT_MAX_LINES).map((line) => truncate(line, maxWidth));
  const hidden = lines.length - shown.length;
  return hidden > 0 ? [...shown, `… (+${hidden} linhas)`].join("\n") : shown.join("\n");
}

function ToolItem({ item }: { item: Extract<ScreenItem, { kind: "tool" }> }): ReactNode {
  const columns = useColumns();
  const margin = item.isNested ? OUTPUT_INDENT + 2 : OUTPUT_INDENT;
  return (
    <Box flexDirection="column">
      <ToolLine label={item.summary} state={item.ok ? "ok" : "error"} isNested={item.isNested} />
      {item.output !== null && item.output !== "" && (
        <Box
          marginLeft={margin}
          paddingLeft={1}
          borderStyle="single"
          borderColor="gray"
          borderTop={false}
          borderBottom={false}
          borderRight={false}
        >
          <Text dimColor>{limitLines(item.output, columns - margin - OUTPUT_PADDING)}</Text>
        </Box>
      )}
    </Box>
  );
}

function ErrorBox({ text }: { text: string }): ReactNode {
  const { message, hint } = formatErrorMessage(text);
  return (
    <Box flexDirection="column" borderStyle="round" borderColor="red" paddingX={1}>
      <Text color="red" bold>
        ✗ Erro
      </Text>
      <Text>{message}</Text>
      {hint && <Text color="yellow">{hint}</Text>}
    </Box>
  );
}

function UserMessage({ text }: { text: string }): ReactNode {
  return (
    <Box
      marginTop={1}
      paddingLeft={1}
      borderStyle="bold"
      borderColor={ACCENT_COLOR}
      borderTop={false}
      borderBottom={false}
      borderRight={false}
    >
      <Text>{text}</Text>
    </Box>
  );
}

const AGENT_MARKS: Readonly<Record<string, string>> = {
  "→": ACCENT_COLOR,
  "✓": "green",
  "✗": "red",
};

function AgentLine({ text }: { text: string }): ReactNode {
  const mark = text.charAt(0);
  const color = AGENT_MARKS[mark];
  if (!color) return <Text dimColor>{`  ↳ ${text}`}</Text>;
  const icon = mark === "→" ? "↳" : mark;
  return (
    <Text>
      {"  "}
      <Text color={color}>{icon}</Text>
      <Text>{text.slice(1)}</Text>
    </Text>
  );
}

const PLAN_MARK_COLORS: Readonly<Record<string, string>> = {
  "✓": "green",
  "✗": "red",
  "…": "yellow",
};

const PLAN_MARK_PATTERN = /^\s*\d+\.\s(\S)/;

export function PlanText({ text }: { text: string }): ReactNode {
  const [title, ...tasks] = text.split("\n");
  return (
    <Box flexDirection="column" marginTop={1}>
      <Text color={ACCENT_COLOR} bold>
        {title}
      </Text>
      {tasks.map((line) => (
        <Text key={line} color={PLAN_MARK_COLORS[PLAN_MARK_PATTERN.exec(line)?.[1] ?? ""]}>
          {line}
        </Text>
      ))}
    </Box>
  );
}

type HeaderProps = Readonly<{ workspace: string; modelId: string; version: string }>;

export function Header({ workspace, modelId, version }: HeaderProps): ReactNode {
  const columns = useColumns();
  return (
    <Box
      flexDirection="column"
      borderStyle="round"
      borderColor={ACCENT_COLOR}
      paddingX={1}
      width={columns}
    >
      <Text>
        <Text bold color={ACCENT_COLOR}>
          sime
        </Text>
        {version !== "" && <Text dimColor>{` v${version}`}</Text>}
      </Text>
      <Text>{`Modelo ${modelId}`}</Text>
      <Text dimColor>{truncate(workspace, columns - 6)}</Text>
      <Text dimColor>/help comandos · Esc cancela · Ctrl+C sai</Text>
    </Box>
  );
}

export function HistoryItem({ item, version }: { item: ScreenItem; version: string }): ReactNode {
  switch (item.kind) {
    case "tool":
      return <ToolItem item={item} />;
    case "header":
      return <Header workspace={item.workspace} modelId={item.modelId} version={version} />;
    case "user":
      return <UserMessage text={item.text} />;
    case "assistant":
      return (
        <Box marginTop={1} paddingLeft={2}>
          <Markdown source={item.text} />
        </Box>
      );
    case "agent":
      return <AgentLine text={item.text} />;
    case "plan":
      return <PlanText text={item.text} />;
    case "error":
      return <ErrorBox text={item.text} />;
    default:
      return <Text color="yellow">{item.text}</Text>;
  }
}
