import { afterAll, expect, test } from "bun:test";
import {
  handOffServerRelease,
  RELEASE_COMMAND,
  releaseServersIfLast,
} from "../../src/app/server-release.ts";
import { resolveSimePaths } from "../../src/config/paths.ts";
import { createSharedEmbeddingRuntime } from "../../src/context/embedding-runtime.ts";
import { createModelManager } from "../../src/models/model-manager.ts";
import { makeWorkspace } from "../helpers.ts";
import { createRunWorld } from "../models/run-fixtures.ts";

const embeddingServer = Bun.serve({
  port: 0,
  async fetch(request) {
    const body = (await request.json()) as { input: string[] };
    return Response.json({ data: body.input.map((_, index) => ({ index, embedding: [1, 0] })) });
  },
});
afterAll(() => embeddingServer.stop(true));

/** Uma tela com chat carregado e embedding subido, como no meio de uma indexação. */
async function screenWithServers(world: ReturnType<typeof createRunWorld>, pid: number) {
  const screen = world.instance(pid);
  const manager = createModelManager({
    binaryPath: "/bin/llama-server",
    modelsDir: "/models",
    logsDir: "/logs",
    models: {
      primary: {
        file: "m.gguf",
        contextTokens: 16384,
        gpuLayers: -1,
        requiredMiB: 3200,
        totalLayers: 32,
      },
    },
    registry: screen.registry,
    lease: screen.lease,
    readFreeVram: async () => 10_000,
    startServer: world.startServer,
    now: () => world.clock.now,
    checkIntervalMs: 0,
  });
  await manager.acquire("primary");
  const embeddings = createSharedEmbeddingRuntime({
    binaryPath: "/bin/llama-server",
    modelPath: "/models/emb.gguf",
    logFile: "/logs/emb.log",
    device: "gpu",
    requiredMiB: 1180,
    registry: screen.registry,
    lease: screen.lease,
    dimensions: 2,
    startServer: async (options) => ({
      ...(await world.startServer(options)),
      baseUrl: `http://127.0.0.1:${embeddingServer.port}`,
    }),
    readFreeVram: async () => 10_000,
    now: () => world.clock.now,
    checkIntervalMs: 0,
  });
  await embeddings.embedder.embedDocuments(["trecho"]);
  return { ...screen, manager, embeddings };
}

/** O processo de saída não tem lease: um registro sem lease, como o do `sime __release-servers`. */
function releaseRegistry(world: ReturnType<typeof createRunWorld>) {
  const helper = world.instance(5000);
  helper.lease.close();
  return helper.registry;
}

test("a tela some no meio da saída (segundo Ctrl+C) e o processo de saída desliga chat e embedding", async () => {
  const world = createRunWorld();
  const screen = await screenWithServers(world, 1001);
  expect(world.runningServers()).toBe(2);
  // Saída: lease apagada, entrega feita, e a tela morre antes de desligar qualquer coisa.
  screen.lease.close();
  const spawned: string[][] = [];
  const paths = resolveSimePaths({ SIME_HOME: makeWorkspace() });
  expect(handOffServerRelease(paths, screen.registry, (argv) => spawned.push(argv))).toBe(
    "spawned",
  );
  expect(spawned[0]?.slice(-3)).toEqual([RELEASE_COMMAND, "1001", ""]);
  screen.manager.detach();
  screen.embeddings.detach();
  const saved: string[] = [];
  const releasing = releaseServersIfLast({
    registry: releaseRegistry(world),
    parent: { pid: 1001, startTicks: null },
    beforeChatStop: async () => void saved.push("slot salvo"),
  });
  await Bun.sleep(30);
  // Ainda espera a tela terminar de sair.
  expect(world.runningServers()).toBe(2);
  world.alive.delete(1001);
  await releasing;
  expect(world.runningServers()).toBe(0);
  expect(saved).toEqual(["slot salvo"]);
  expect(screen.registry.readServer("embedding")).toMatchObject({
    status: "stopped",
    reason: "a última tela do sime foi fechada",
  });
});

test("com outra tela aberta, não há entrega e os servidores continuam com ela", async () => {
  const world = createRunWorld();
  const a = await screenWithServers(world, 1001);
  world.instance(1002);
  a.lease.close();
  const paths = resolveSimePaths({ SIME_HOME: makeWorkspace() });
  expect(handOffServerRelease(paths, a.registry, () => {})).toBe("not-needed");
  world.alive.delete(1001);
  await releaseServersIfLast({
    registry: releaseRegistry(world),
    parent: { pid: 1001, startTicks: null },
  });
  expect(world.runningServers()).toBe(2);
});
