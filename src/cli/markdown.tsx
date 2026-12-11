import { Box, Text } from "ink";
import type { ReactNode } from "react";
import {
  type InlineSegment,
  type MarkdownBlock,
  parseInline,
  parseMarkdown,
} from "./markdown-parse.ts";
import { ACCENT_COLOR } from "./theme.ts";

const HEADING_COLOR = ACCENT_COLOR;
const CODE_COLOR = "yellow";

function InlineText({ text }: { text: string }): ReactNode {
  return (
    <Text>
      {parseInline(text).map((segment, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: segmentos são estáticos e sem identidade própria
        <Segment key={index} segment={segment} />
      ))}
    </Text>
  );
}

function Segment({ segment }: { segment: InlineSegment }): ReactNode {
  if (segment.kind === "bold") return <Text bold>{segment.text}</Text>;
  if (segment.kind === "italic") return <Text italic>{segment.text}</Text>;
  if (segment.kind === "code") return <Text color={CODE_COLOR}>{segment.text}</Text>;
  return <Text>{segment.text}</Text>;
}

function CodeBlock({ language, lines }: { language: string; lines: readonly string[] }): ReactNode {
  return (
    <Box borderStyle="round" borderColor="gray" paddingX={1} flexDirection="column">
      {language !== "" && (
        <Text dimColor bold>
          {language}
        </Text>
      )}
      {lines.map((line, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: linhas de código podem repetir
        <Text key={index} color={CODE_COLOR}>
          {line === "" ? " " : line}
        </Text>
      ))}
    </Box>
  );
}

function BlockView({ block }: { block: MarkdownBlock }): ReactNode {
  if (block.kind === "heading") {
    return (
      <Text bold underline={block.level === 1} color={HEADING_COLOR}>
        {block.text}
      </Text>
    );
  }
  if (block.kind === "code") return <CodeBlock language={block.language} lines={block.lines} />;
  if (block.kind === "list") {
    return (
      <Box flexDirection="column">
        {block.items.map((item, index) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: itens podem repetir
          <Box key={index}>
            <Text color={HEADING_COLOR}>{block.ordered ? `${index + 1}. ` : "• "}</Text>
            <InlineText text={item} />
          </Box>
        ))}
      </Box>
    );
  }
  return <InlineText text={block.text} />;
}

export function Markdown({ source }: { source: string }): ReactNode {
  return (
    <Box flexDirection="column" gap={1}>
      {parseMarkdown(source).map((block, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: blocos não têm id
        <BlockView key={index} block={block} />
      ))}
    </Box>
  );
}
