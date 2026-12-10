import { expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { detectCheckCommand } from "../../src/validation/check-command.ts";

function project(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), "sime-check-"));
  for (const [name, content] of Object.entries(files)) writeFileSync(join(root, name), content);
  return root;
}
const pkg = (scripts: Record<string, string>) => JSON.stringify({ scripts });

test("package.json: check antes de test, gerenciador pelo lockfile", () => {
  expect(
    detectCheckCommand(project({ "package.json": pkg({ check: "x", test: "y" }), "bun.lock": "" })),
  ).toBe("bun run check");
  expect(detectCheckCommand(project({ "package.json": pkg({ test: "y" }), "bun.lockb": "" }))).toBe(
    "bun run test",
  );
  expect(
    detectCheckCommand(project({ "package.json": pkg({ test: "y" }), "pnpm-lock.yaml": "" })),
  ).toBe("pnpm run test");
  expect(detectCheckCommand(project({ "package.json": pkg({ test: "y" }), "yarn.lock": "" }))).toBe(
    "yarn test",
  );
  expect(
    detectCheckCommand(project({ "package.json": pkg({ test: "y" }), "package-lock.json": "" })),
  ).toBe("npm run test");
  expect(detectCheckCommand(project({ "package.json": pkg({ test: "y" }) }))).toBe("npm run test");
});

test("package.json sem script ou quebrado dá null", () => {
  expect(detectCheckCommand(project({ "package.json": pkg({ build: "x" }) }))).toBeNull();
  expect(detectCheckCommand(project({ "package.json": "{quebrado" }))).toBeNull();
});

test("python, rust, go e nada", () => {
  expect(detectCheckCommand(project({ "pyproject.toml": "", "uv.lock": "" }))).toBe(
    "uv run pytest",
  );
  expect(detectCheckCommand(project({ "pyproject.toml": "" }))).toBe("pytest");
  expect(detectCheckCommand(project({ "Cargo.toml": "" }))).toBe("cargo test");
  expect(detectCheckCommand(project({ "go.mod": "" }))).toBe("go test ./...");
  expect(detectCheckCommand(project({}))).toBeNull();
});
