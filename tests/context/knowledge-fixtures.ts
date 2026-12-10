import { join } from "node:path";
import { openKnowledgeStore } from "../../src/context/knowledge-store.ts";
import type { DiscoveredFile, ExtractedFile } from "../../src/context/types.ts";
import { makeWorkspace } from "../helpers.ts";

export const TEST_DIMENSIONS = 4;

export function openTestStore(withVectors = true, dir = makeWorkspace()) {
  return openKnowledgeStore({
    dbPath: join(dir, "knowledge.db"),
    dimensions: TEST_DIMENSIONS,
    ...(withVectors ? { vectorExtensionPath: requireVectorPath() } : {}),
  });
}

function requireVectorPath(): string {
  return require("sqlite-vec").getLoadablePath();
}

export function makeFile(path: string, mtimeMs = 1000, sizeBytes = 10): DiscoveredFile {
  return { path, kind: "code", language: "typescript", sizeBytes, mtimeMs };
}

export const SAMPLE_EXTRACTED: ExtractedFile = {
  chunks: [
    {
      kind: "symbol",
      startLine: 1,
      endLine: 3,
      title: "parseConfig",
      text: "export function parseConfig(raw: string) { return validate(raw); }",
    },
    {
      kind: "symbol",
      startLine: 5,
      endLine: 8,
      title: "loadSettings",
      text: "export function loadSettings() { return parseConfig(read()); }",
    },
  ],
  symbols: [
    {
      name: "parseConfig",
      qualifiedName: "parseConfig",
      kind: "function",
      startLine: 1,
      endLine: 3,
    },
    {
      name: "loadSettings",
      qualifiedName: "loadSettings",
      kind: "function",
      startLine: 5,
      endLine: 8,
    },
  ],
  edges: [
    { kind: "calls", fromQualifiedName: "loadSettings", targetName: "parseConfig", line: 6 },
    { kind: "calls", fromQualifiedName: "parseConfig", targetName: "validate", line: 2 },
  ],
};
