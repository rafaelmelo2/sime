import { mkdtempSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ProviderStreamEvent } from "../src/providers/types.ts";
import type { ToolContext } from "../src/tools/types.ts";

export function makeWorkspace(): string {
  return realpathSync(mkdtempSync(join(tmpdir(), "sime-test-")));
}

export function makeContext(workspaceRoot: string, approve = true): ToolContext {
  return {
    workspaceRoot,
    readRoots: [],
    signal: new AbortController().signal,
    requestApproval: async () => approve,
  };
}

export async function collect<T>(iterable: AsyncIterable<T>): Promise<T[]> {
  const items: T[] = [];
  for await (const item of iterable) items.push(item);
  return items;
}

export function sseBody(lines: readonly string[]): Response {
  return new Response(`${lines.join("\n\n")}\n\n`, {
    headers: { "content-type": "text/event-stream" },
  });
}

export type { ProviderStreamEvent };
