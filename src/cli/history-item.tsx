import { Box, Text } from "ink";
import type { ReactNode } from "react";
import { Markdown } from "./markdown.tsx";
import type { PendingTool, ScreenItem } from "./screen-state.ts";

type ToolLineProps = { tool: string; summary: string; mark: string; isNested?: boolean };

export function ToolLine({ tool, summary, mark, isNested = false }: ToolLineProps) {
  return (
    <Text>
      {isNested ? "  " : ""}
      <Text color="magenta">{tool}</Text> <Text dimColor>{summary}</Text> {mark}
    </Text>
  );
}

export function PendingToolLine({ pending }: { pending: PendingTool }): ReactNode {
  return (
    <ToolLine
      tool={pending.tool}
      summary={pending.summary}
      mark="..."
      isNested={pending.isNested}
    />
  );
}

function ToolItem({ item }: { item: Extract<ScreenItem, { kind: "tool" }> }): ReactNode {
  const mark = item.ok ? "ok" : "erro";
  return (
    <Box flexDirection="column">
      <ToolLine tool={item.tool} summary={item.summary} mark={mark} isNested={item.isNested} />
      {item.output !== null && <Text dimColor>{item.output}</Text>}
    </Box>
  );
}

export function HistoryItem({ item }: { item: ScreenItem }): ReactNode {
  switch (item.kind) {
    case "tool":
      return <ToolItem item={item} />;
    case "header":
      return (
        <Text bold color="cyan">
          {item.text}
        </Text>
      );
    case "user":
      return <Text color="green">{`> ${item.text}`}</Text>;
    case "assistant":
      return <Markdown source={item.text} />;
    case "agent":
    case "plan":
      return <Text color="cyan">{item.text}</Text>;
    case "error":
      return <Text color="red">{item.text}</Text>;
    default:
      return <Text color="yellow">{item.text}</Text>;
  }
}
