import { Box, Text } from "ink";
import type { ReactNode } from "react";
import { Markdown } from "./markdown.tsx";
import type { PendingTool, ScreenItem } from "./screen-state.ts";

export function ToolLine({ tool, summary, mark }: { tool: string; summary: string; mark: string }) {
  return (
    <Text>
      <Text color="magenta">{tool}</Text> <Text dimColor>{summary}</Text> {mark}
    </Text>
  );
}

export function PendingToolLine({ pending }: { pending: PendingTool }): ReactNode {
  return <ToolLine tool={pending.tool} summary={pending.summary} mark="..." />;
}

function ToolItem({ item }: { item: Extract<ScreenItem, { kind: "tool" }> }): ReactNode {
  const mark = item.ok ? "ok" : "erro";
  return (
    <Box flexDirection="column">
      <ToolLine tool={item.tool} summary={item.summary} mark={mark} />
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
    case "error":
      return <Text color="red">{item.text}</Text>;
    default:
      return <Text color="yellow">{item.text}</Text>;
  }
}
