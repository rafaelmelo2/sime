import { afterAll, expect, test } from "bun:test";
import {
  chooseEmbeddingPlacement,
  createEmbeddingGpuEvictor,
  createSharedEmbeddingRuntime,
} from "../../src/context/embedding-runtime.ts";
import {
  cpuEmbeddingThreads,
  defaultCpuThreads,
  type LlamaServer,
  type LlamaServerOptions,
} from "../../src/models/llama-server.ts";
import { createRunWorld } from "../models/run-fixtures.ts";

const DIMENSIONS = 4;
const embeddingServer = Bun.serve({
  port: 0,
  async fetch(request) {
    const body = (await request.json()) as { input: string[] };
    return Response.json({
      data: body.input.map((_, index) => ({ index, embedding: [1, 0, 0, 0] })),
    });
  },
});
const slowServer = Bun.serve({
  port: 0,
  async fetch(request) {
    const body = (await request.json()) as { input: string[] };
    await Bun.sleep(60);
    return Response.json({
      data: body.input.map((_, index) => ({ index, embedding: [1, 0, 0, 0] })),
    });
  },
});
/** Conta os lotes de indexação (mais de um trecho) que chegaram ao servidor. */
const batches = { count: 0 };
const countingServer = Bun.serve({
  port: 0,
  async fetch(request) {
    const body = (await request.json()) as { input: string[] };
    if (body.input.length > 1) batches.count++;
    return Response.json({
      data: body.input.map((_, index) => ({ index, embedding: [1, 0, 0, 0] })),
    });
  },
});
/** Lote lento (como na CPU) que registra quantos lotes começaram e quantos foram largados. */
const slowBatches = { started: 0, dropped: 0 };
const slowBatchServer = Bun.serve({
  port: 0,
  async fetch(request) {
    const body = (await request.json()) as { input: string[] };
    if (body.input.length > 1) {
      slowBatches.started++;
      request.signal.addEventListener("abort", () => slowBatches.dropped++);
      await Bun.sleep(400);
    }
    return Response.json({
      data: body.input.map((_, index) => ({ index, embedding: [1, 0, 0, 0] })),
    });
  },
});
afterAll(() => {
  slowBatchServer.stop(true);
  embeddingServer.stop(true);
  slowServer.stop(true);
  countingServer.stop(true);
});

test("embeddings na GPU só quando a config pede e a VRAM livre comporta com a folga", () => {
  const base = { requiredMiB: 1180, chatLoading: false } as const;
  expect(chooseEmbeddingPlacement({ ...base, device: "gpu", freeVramMiB: 1692 })).toBe("gpu");
  expect(chooseEmbeddingPlacement({ ...base, device: "gpu", freeVramMiB: 1691 })).toBe("cpu");
  expect(chooseEmbeddingPlacement({ ...base, device: "gpu-assist", freeVramMiB: 5000 })).toBe(
    "gpu",
  );
  expect(chooseEmbeddingPlacement({ ...base, device: "cpu", freeVramMiB: 5000 })).toBe("cpu");
  expect(chooseEmbeddingPlacement({ ...base, device: "gpu", freeVramMiB: null })).toBe("cpu");
  expect(
    chooseEmbeddingPlacement({ ...base, device: "gpu", freeVramMiB: 5000, chatLoading: true }),
  ).toBe("cpu");
});

function runtimeFor(
  world: ReturnType<typeof createRunWorld>,
  pid: number,
  freeMiB: number,
  port = embeddingServer.port,
) {
  const { registry, lease } = world.instance(pid);
  const startServer = async (options: LlamaServerOptions): Promise<LlamaServer> => {
    const server = await world.startServer(options);
    return { ...server, baseUrl: `http://127.0.0.1:${port}` };
  };
  const runtime = createSharedEmbeddingRuntime({
    chatTurnPollMs: 5,
    binaryPath: "/bin/llama-server",
    modelPath: "/models/emb.gguf",
    logFile: "/logs/emb.log",
    device: "gpu",
    requiredMiB: 1180,
    registry,
    lease,
    dimensions: DIMENSIONS,
    startServer,
    readFreeVram: async () => freeMiB,
    now: () => world.clock.now,
    checkIntervalMs: 0,
  });
  return { runtime, registry, lease };
}

test("sobe com todas as camadas na GPU quando cabe e na CPU (GPU escondida) quando não cabe", async () => {
  const roomy = createRunWorld();
  await runtimeFor(roomy, 1001, 4000).runtime.embedder.embedQuery("oi");
  expect(roomy.started[0]).toMatchObject({ gpuLayers: -1, role: "embedding", detached: true });
  expect(roomy.started[0]?.cudaVisibleDevices).toBeUndefined();
  const tight = createRunWorld();
  await runtimeFor(tight, 1001, 1000).runtime.embedder.embedQuery("oi");
  expect(tight.started[0]).toMatchObject({ gpuLayers: 0, cudaVisibleDevices: "" });
});

test("chat tem prioridade: o embedding sai da GPU entre lotes e o próximo lote sobe na CPU", async () => {
  const world = createRunWorld();
  const { runtime, registry } = runtimeFor(world, 1001, 4000);
  const texts = Array.from({ length: 20 }, (_, index) => `trecho ${index}`);
  expect(await runtime.embedder.embedDocuments(texts)).toHaveLength(20);
  expect(world.started).toHaveLength(1);
  // Outra tela começa a carregar o chat e pede a VRAM.
  const chat = world.instance(1002);
  chat.registry.writeServer("chat", {
    status: "loading",
    spec: {
      key: "chat",
      modelId: "small",
      contextTokens: 16384,
      label: "normal",
      slots: 1,
      gpuLayers: -1,
      vramMiB: 3200,
    },
    owner: { pid: 1002, startTicks: null },
    server: null,
    at: world.clock.now,
  });
  await createEmbeddingGpuEvictor(chat.registry)();
  expect(registry.readServer("embedding")).toMatchObject({ status: "stopped" });
  expect(await runtime.embedder.embedDocuments(texts)).toHaveLength(20);
  expect(world.started[1]).toMatchObject({ gpuLayers: 0, cudaVisibleDevices: "" });
});

test("duas telas compartilham o servidor de embedding e só a última desliga", async () => {
  const world = createRunWorld();
  const a = runtimeFor(world, 1001, 4000);
  const b = runtimeFor(world, 1002, 4000);
  await a.runtime.embedder.embedQuery("oi");
  await b.runtime.embedder.embedQuery("oi");
  expect(world.started).toHaveLength(1);
  a.lease.close();
  await a.runtime.stop();
  expect(world.runningServers()).toBe(1);
  b.lease.close();
  await b.runtime.stop();
  expect(world.runningServers()).toBe(0);
});

test("indexação contínua de outra tela cede a GPU entre lotes quando o chat está subindo", async () => {
  const world = createRunWorld();
  const indexer = runtimeFor(world, 1001, 4000, slowServer.port);
  const texts = Array.from({ length: 16 * 30 }, (_, index) => `trecho ${index}`);
  await indexer.runtime.embedder.embedQuery("aquece");
  const indexing = indexer.runtime.embedder.embedDocuments(texts);
  await Bun.sleep(100);
  const chat = world.instance(1002);
  chat.registry.writeServer("chat", {
    status: "loading",
    spec: {
      key: "chat",
      modelId: "small",
      contextTokens: 16384,
      label: "normal",
      slots: 1,
      gpuLayers: -1,
      vramMiB: 3200,
    },
    owner: { pid: 1002, startTicks: null },
    server: null,
    at: world.clock.now,
  });
  const started = Date.now();
  await createEmbeddingGpuEvictor(chat.registry)();
  expect(Date.now() - started).toBeLessThan(2000);
  expect(await indexing).toHaveLength(texts.length);
  expect(world.started.at(-1)).toMatchObject({ gpuLayers: 0 });
});

test("na CPU o embedding usa no máximo 1/4 dos núcleos lógicos (mínimo 2); na GPU, a metade", async () => {
  expect(cpuEmbeddingThreads(12)).toBe(3);
  expect(cpuEmbeddingThreads(4)).toBe(2);
  expect(cpuEmbeddingThreads(32)).toBe(8);
  const tight = createRunWorld();
  await runtimeFor(tight, 1001, 1000).runtime.embedder.embedQuery("oi");
  expect(tight.started[0]).toMatchObject({ gpuLayers: 0, threads: cpuEmbeddingThreads() });
  const roomy = createRunWorld();
  await runtimeFor(roomy, 1001, 4000).runtime.embedder.embedQuery("oi");
  expect(roomy.started[0]).toMatchObject({ gpuLayers: -1, threads: defaultCpuThreads() });
});

test("indexação pausa enquanto um turno do chat de qualquer tela está em andamento e segue depois", async () => {
  const world = createRunWorld();
  const indexer = runtimeFor(world, 1001, 1000, countingServer.port);
  const chat = world.instance(1002);
  const texts = Array.from({ length: 48 }, (_, index) => `trecho ${index}`);
  batches.count = 0;
  const release = chat.lease.holdChatTurn();
  const indexing = indexer.runtime.embedder.embedDocuments(texts);
  await Bun.sleep(60);
  expect(batches.count).toBe(0);
  // A busca de contexto do próprio turno não espera a pausa.
  expect(await indexer.runtime.embedder.embedQuery("consulta do turno")).toHaveLength(DIMENSIONS);
  release();
  expect(await indexing).toHaveLength(texts.length);
  expect(batches.count).toBe(3);
});

test("turno que começa no meio de um lote: o lote é largado e refeito depois do turno", async () => {
  const world = createRunWorld();
  const indexer = runtimeFor(world, 1001, 1000, slowBatchServer.port);
  const chat = world.instance(1002);
  await indexer.runtime.embedder.embedQuery("sobe o servidor");
  const texts = Array.from({ length: 32 }, (_, index) => `trecho ${index}`);
  slowBatches.started = 0;
  slowBatches.dropped = 0;
  const indexing = indexer.runtime.embedder.embedDocuments(texts);
  await Bun.sleep(100);
  expect(slowBatches.started).toBe(1);
  const release = chat.lease.holdChatTurn();
  await Bun.sleep(150);
  expect(slowBatches.dropped).toBe(1);
  release();
  expect(await indexing).toHaveLength(texts.length);
  expect(slowBatches.started).toBe(3);
});
