import { expect, test } from "bun:test";
import { chmodSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { buildServerArgs, startLlamaServer } from "../../src/models/llama-server.ts";
import { makeWorkspace } from "../helpers.ts";

function writeFakeBinary(dir: string, body: string): string {
  const path = join(dir, "llama-server");
  writeFileSync(path, `#!/usr/bin/env bash\n${body}\n`);
  chmodSync(path, 0o755);
  return path;
}

const base = {
  modelPath: "/m/Qwen3.gguf",
  contextTokens: 16384,
  gpuLayers: -1,
  role: "chat" as const,
};

test("flags: um slot, -ngl 99 para -1 e só loopback", () => {
  const args = buildServerArgs({ ...base, binaryPath: "x", logFile: "y" }, 1234).join(" ");
  expect(args).toContain("-np 1");
  expect(args).toContain("-ngl 99");
  expect(args).toContain("--host 127.0.0.1 --port 1234");
  expect(args).toContain("--no-webui");
  expect(args).not.toContain("--slot-save-path");
  const cached = buildServerArgs(
    { ...base, binaryPath: "x", logFile: "y", slotSavePath: "/c/prompt/" },
    1234,
  ).join(" ");
  expect(cached).toContain("--slot-save-path /c/prompt/");
});

test("paralelismo: -np N com N janelas inteiras e KV separado por slot", () => {
  const args = buildServerArgs(
    { ...base, binaryPath: "x", logFile: "y", parallelSlots: 2 },
    1234,
  ).join(" ");
  expect(args).toContain("-c 32768 -np 2 --no-kv-unified");
});

test("papel embedding usa --embedding e não usa jinja nem cache-type", () => {
  const args = buildServerArgs(
    { ...base, role: "embedding", binaryPath: "x", logFile: "y" },
    1234,
  ).join(" ");
  expect(args).toContain("--embedding -ub 512 -b 512");
  expect(args).toContain("-np 1");
  expect(args).not.toContain("--jinja");
  expect(args).not.toContain("--cache-type");
});

test("sobe, responde /health e para com SIGTERM", async () => {
  const dir = makeWorkspace();
  const serverScript = join(dir, "fake.ts");
  writeFileSync(
    serverScript,
    "Bun.serve({ port: Number(process.argv[2]), hostname: '127.0.0.1', fetch: () => new Response('ok') });",
  );
  const bun = process.execPath;
  const binaryPath = writeFakeBinary(
    dir,
    `while [ "$1" != "--port" ]; do shift; done\nexec ${bun} ${serverScript} "$2"`,
  );
  const server = await startLlamaServer({
    ...base,
    binaryPath,
    logFile: join(dir, "logs", "llama.log"),
  });
  expect((await fetch(`${server.baseUrl}/health`)).status).toBe(200);
  expect(server.modelId).toBe("Qwen3");
  await server.stop();
  await expect(fetch(`${server.baseUrl}/health`)).rejects.toThrow();
});

test("falha cedo mostrando o fim do log quando o processo morre", async () => {
  const dir = makeWorkspace();
  const binaryPath = writeFakeBinary(dir, "echo 'modelo corrompido' >&2\nexit 3");
  const logFile = join(dir, "llama.log");
  await expect(startLlamaServer({ ...base, binaryPath, logFile })).rejects.toThrow(
    /código 3[\s\S]*modelo corrompido/,
  );
  expect(readFileSync(logFile, "utf8")).toContain("modelo corrompido");
});

test("kvOffload false adiciona --no-kv-offload; o padrão não", () => {
  const base = {
    binaryPath: "/b",
    modelPath: "/m.gguf",
    contextTokens: 16384,
    gpuLayers: -1,
    logFile: "/l",
    role: "chat",
  } as const;
  expect(buildServerArgs({ ...base, kvOffload: false }, 1)).toContain("--no-kv-offload");
  expect(buildServerArgs(base, 1)).not.toContain("--no-kv-offload");
});
