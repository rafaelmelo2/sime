import type { ContextEngine } from "../context/engine-types.ts";
import type { MemoryStore } from "../memory/types.ts";
import { createContextTools } from "./context-tools.ts";
import { editFileTool } from "./edit-file.ts";
import { listDirTool } from "./list-dir.ts";
import { createMemoryTools, type MemoryToolsOptions } from "./memory-tools.ts";
import { readFileTool } from "./read-file.ts";
import { createToolRegistry, type RegisteredTool } from "./registry.ts";
import { runCommandTool } from "./run-command.ts";
import { searchTextTool } from "./search-text.ts";
import type { ToolRegistry } from "./types.ts";
import { writeFileTool } from "./write-file.ts";

const DEFAULT_TOOLS: readonly RegisteredTool[] = [
  readFileTool,
  listDirTool,
  searchTextTool,
  writeFileTool,
  editFileTool,
  runCommandTool,
];

export function createDefaultToolRegistry(): ToolRegistry {
  return createToolRegistry(DEFAULT_TOOLS);
}

export type SessionToolRegistryOptions = Readonly<{
  engine?: ContextEngine;
  memory?: MemoryStore;
  workspace: string;
  getSessionId: () => string;
  onMemoryChanged: MemoryToolsOptions["onMemoryChanged"];
}>;

/** Ferramentas padrão mais as de contexto e memória, quando o motor e o banco existem. */
export function createSessionTools(options: SessionToolRegistryOptions): RegisteredTool[] {
  const { engine, memory, workspace, getSessionId, onMemoryChanged } = options;
  return [
    ...DEFAULT_TOOLS,
    ...(engine ? createContextTools(engine) : []),
    ...(memory ? createMemoryTools({ memory, workspace, getSessionId, onMemoryChanged }) : []),
  ];
}

export function createSessionToolRegistry(options: SessionToolRegistryOptions): ToolRegistry {
  return createToolRegistry(createSessionTools(options));
}
