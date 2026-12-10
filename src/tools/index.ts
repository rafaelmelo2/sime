import { editFileTool } from "./edit-file.ts";
import { listDirTool } from "./list-dir.ts";
import { readFileTool } from "./read-file.ts";
import { createToolRegistry } from "./registry.ts";
import { runCommandTool } from "./run-command.ts";
import { searchTextTool } from "./search-text.ts";
import type { ToolRegistry } from "./types.ts";
import { writeFileTool } from "./write-file.ts";

export function createDefaultToolRegistry(): ToolRegistry {
  return createToolRegistry([
    readFileTool,
    listDirTool,
    searchTextTool,
    writeFileTool,
    editFileTool,
    runCommandTool,
  ]);
}
