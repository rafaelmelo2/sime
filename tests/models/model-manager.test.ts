import { expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  createModelManager,
  type ModelEvent,
  type ModelManagerOptions,
  type SlotModel,
} from "../../src/models/model-manager.ts";
import { createRunWorld } from "./run-fixtures.ts";

const primary: SlotModel = {
  file: "small.gguf",
  contextTokens: 16384,
  gpuLayers: -1,
  requiredMiB: 3200,
  totalLayers: 32,
  kvMiBPerKiloToken: 22,
};
const strong: SlotModel = { ...primary, file: "big.gguf", requiredMiB: 7000 };
const long: SlotModel = {
  ...primary,
  contextTokens: 131_072,
  kvOffload: false,
  kvMiBPerKiloToken: 22,
};

type World = ReturnType<typeof createRunWorld>;

function screen(
  world: World,
  pid: number,
  overrides: Partial<ModelManagerOptions> = {},
  freeMiB: number | null = 10_000,
) {
  const { registry, lease } = world.instance(pid);
  const events: ModelEvent[] = [];
  const manager = createModelManager({
    binaryPath: "/bin/llama-server",
    modelsDir: "/models",
    logsDir: "/logs",
    models: { primary, strong, long },
    registry,
    lease,
    onEvent: (event) => events.push(event),
    readFreeVram: async () => freeMiB,
    readAvailableRam: async () => 20_000,
    startServer: world.startServer,
    now: () => world.clock.now,
    checkIntervalMs: 0,
    pollMs: 5,
    ...overrides,
  });
  return { manager, lease, events, registry };
}

test("acquire do mesmo slot reaproveita o servidor, que sobe destacado", async () => {
  const world = createRunWorld();
  const { manager } = screen(world, 1001);
  const first = await manager.acquire("primary");
  expect(await manager.acquire("primary")).toEqual(first);
  expect(world.started).toHaveLength(1);
  expect(world.started[0]).toMatchObject({ role: "chat", detached: true, parallelSlots: 1 });
});

test("troca de slot descarrega o atual e emite carregando, carregado e descarregado com motivo", async () => {
  const world = createRunWorld();
  const { manager, events } = screen(world, 1001);
  await manager.acquire("primary");
  const acquired = await manager.acquire("strong");
  expect(acquired.modelId).toBe("big");
  expect(events.map((event) => event.type)).toEqual([
    "model.loading",
    "model.loaded",
    "model.unloaded",
    "model.loading",
    "model.loaded",
  ]);
  expect(events[2]).toEqual({
    type: "model.unloaded",
    modelId: "small",
    reason: "troca para forte",
  });
  expect(events[4]).toMatchObject({ modelId: "big", mode: "forte" });
  expect(world.runningServers()).toBe(1);
});

test("gpuLayers -1 planeja pela VRAM livre; fixado na config é respeitado; sem NVIDIA fica automático", async () => {
  const world = createRunWorld();
  await screen(world, 1001, {}, 4096).manager.acquire("strong");
  expect(world.started[0]?.gpuLayers).toBe(16);
  const fixed = createRunWorld();
  await screen(
    fixed,
    1001,
    { models: { primary: { ...primary, gpuLayers: 20 } } },
    4096,
  ).manager.acquire("primary");
  expect(fixed.started[0]?.gpuLayers).toBe(20);
  const noGpu = createRunWorld();
  await screen(noGpu, 1001, {}, null).manager.acquire("primary");
  expect(noGpu.started[0]?.gpuLayers).toBe(-1);
});

test("segunda tela reaproveita o servidor já carregado e fica sabendo pela observação", async () => {
  const world = createRunWorld();
  const a = screen(world, 1001);
  const b = screen(world, 1002);
  const fromA = await a.manager.acquire("primary");
  const fromB = await b.manager.acquire("primary");
  expect(fromB).toEqual(fromA);
  expect(world.started).toHaveLength(1);
  await b.manager.tick();
  expect(b.events).toContainEqual(
    expect.objectContaining({
      type: "model.loaded",
      reason: "já carregado por outra tela do sime",
    }),
  );
});

test("só a última tela a sair desliga o servidor", async () => {
  const world = createRunWorld();
  const a = screen(world, 1001);
  const b = screen(world, 1002);
  await a.manager.acquire("primary");
  await b.manager.acquire("primary");
  a.lease.close();
  await a.manager.release();
  expect(world.runningServers()).toBe(1);
  b.lease.close();
  await b.manager.release();
  expect(world.runningServers()).toBe(0);
  expect(b.registry.readServer("chat")).toMatchObject({
    status: "stopped",
    reason: "a última tela do sime foi fechada",
  });
});

test("lease e trava de processo morto são descartadas", async () => {
  const world = createRunWorld();
  const a = screen(world, 1001);
  const b = screen(world, 1002);
  await a.manager.acquire("primary");
  // A tela 1001 morre sem sair direito, segurando a trava do chat.
  writeFileSync(join(world.dir, "chat.lock"), JSON.stringify({ pid: 1001, startTicks: null }));
  world.alive.delete(1001);
  await b.manager.acquire("primary");
  expect(world.started).toHaveLength(1);
  b.lease.close();
  await b.manager.release();
  expect(world.runningServers()).toBe(0);
});

test("relógio de ociosidade: digitar adia, turno em andamento segura, depois desliga e digitar recarrega", async () => {
  const world = createRunWorld();
  const a = screen(world, 1001, { idleUnloadMs: 30_000 });
  await a.manager.acquire("primary");
  world.clock.now += 20_000;
  a.manager.notifyActivity();
  world.clock.now += 20_000;
  await a.manager.tick();
  expect(world.runningServers()).toBe(1);
  const leave = await a.manager.beginTurn();
  world.clock.now += 60_000;
  await a.manager.tick();
  expect(world.runningServers()).toBe(1);
  leave();
  world.clock.now += 31_000;
  await a.manager.tick();
  expect(world.runningServers()).toBe(0);
  expect(a.events.at(-1)).toEqual({
    type: "model.unloaded",
    modelId: "small",
    reason: "sem uso há 30s",
  });
  a.manager.notifyActivity();
  await a.manager.acquire("primary");
  expect(world.started).toHaveLength(2);
  expect(a.events).toContainEqual(
    expect.objectContaining({ type: "model.loading", reason: "você começou a digitar" }),
  );
});

test("turno buscando contexto (ainda sem ticket) segura o repouso em todas as telas", async () => {
  const world = createRunWorld();
  const a = screen(world, 1001, { idleUnloadMs: 30_000 });
  const b = screen(world, 1002, { idleUnloadMs: 30_000 });
  await a.manager.acquire("primary");
  const release = a.manager.holdTurn();
  // A busca de contexto passa de 30 s (indexação disputando o embedding).
  world.clock.now += 60_000;
  await b.manager.tick();
  await a.manager.tick();
  expect(world.runningServers()).toBe(1);
  release();
  world.clock.now += 31_000;
  await b.manager.tick();
  expect(world.runningServers()).toBe(0);
});

test("fila justa entre telas: a segunda espera e vê a posição", async () => {
  const world = createRunWorld();
  const a = screen(world, 1001);
  const b = screen(world, 1002);
  await a.manager.acquire("primary");
  const leaveA = await a.manager.beginTurn();
  let bAdmitted = false;
  const waiting = b.manager.beginTurn().then((leave) => {
    bAdmitted = true;
    return leave;
  });
  await Bun.sleep(30);
  expect(bAdmitted).toBe(false);
  expect(b.events).toContainEqual({
    type: "turn.activity",
    phase: "queued",
    message: "Na fila, 1 na frente: outra tela do sime está usando o modelo",
  });
  leaveA();
  (await waiting)();
  expect(bAdmitted).toBe(true);
});

test("troca de modelo espera o turno de outra tela; a janela longa serve o normal sem esperar", async () => {
  const world = createRunWorld();
  const a = screen(world, 1001);
  const b = screen(world, 1002);
  const leaveA = await a.manager.beginTurn();
  const longServer = await a.manager.acquire("long");
  // Sem turno, a tela 1002 pede o normal: a longa do mesmo arquivo serve.
  expect(await b.manager.acquire("primary")).toEqual(longServer);
  const strongRequest = b.manager.acquire("strong");
  await Bun.sleep(30);
  expect(world.started).toHaveLength(1);
  expect(b.events).toContainEqual(expect.objectContaining({ type: "status" }));
  leaveA();
  expect((await strongRequest).modelId).toBe("big");
  expect(world.runningServers()).toBe(1);
});

test("janela longa sem RAM livre não sobe e diz o motivo", async () => {
  const world = createRunWorld();
  const { manager } = screen(world, 1001, { readAvailableRam: async () => 1000 });
  expect(await manager.unavailableReason("long")).toContain("RAM livre insuficiente");
  await expect(manager.acquire("long")).rejects.toThrow("1000 MiB livres");
  expect(world.started).toHaveLength(0);
});

test("paralelismo: sobe com N slots quando cabe, recusa e cai para 1 quando não cabe", async () => {
  const world = createRunWorld();
  await screen(world, 1001, { parallelSlots: 2 }, 10_000).manager.acquire("primary");
  expect(world.started[0]?.parallelSlots).toBe(2);
  const tight = createRunWorld();
  const { manager, events } = screen(tight, 1001, { parallelSlots: 2 }, 4000);
  await manager.acquire("primary");
  expect(tight.started[0]?.parallelSlots).toBe(1);
  expect(events).toContainEqual({
    type: "status",
    message: expect.stringContaining("precisam de 4064 MiB de VRAM") as unknown as string,
  });
});

test("chat sem VRAM livre pede espaço (embeddings saem da GPU) antes de subir", async () => {
  const world = createRunWorld();
  let free = 2000;
  let calls = 0;
  const { manager } = screen(world, 1001, {
    readFreeVram: async () => free,
    makeRoomForChat: async () => {
      calls++;
      free = 6000;
    },
  });
  await manager.acquire("primary");
  expect(calls).toBe(1);
  expect(world.started[0]?.gpuLayers).toBe(-1);
});

test("slot forte sem configuração falha dizendo o slot", async () => {
  const world = createRunWorld();
  const { manager } = screen(world, 1001, { models: { primary } });
  expect(manager.hasSlot("strong")).toBe(false);
  await expect(manager.acquire("strong")).rejects.toThrow('Slot "strong"');
});

test("última tela saindo: quem abre no meio não recebe o endereço do servidor que está morrendo", async () => {
  const world = createRunWorld();
  const a = screen(world, 1001);
  const old = await a.manager.acquire("primary");
  let fromC: Promise<{ baseUrl: string }> | undefined;
  world.hooks.onTerminate = async () => {
    // A tela 1003 abre enquanto a 1001 desliga o servidor.
    fromC = screen(world, 1003).manager.acquire("primary");
    await Bun.sleep(20);
  };
  a.lease.close();
  await a.manager.release();
  expect((await fromC)?.baseUrl).not.toBe(old.baseUrl);
  expect(world.runningServers()).toBe(1);
});

test("sair durante a carga do modelo não espera a carga terminar", async () => {
  const world = createRunWorld();
  const { manager, lease } = screen(world, 1001, {
    startServer: (options) =>
      new Promise((_, reject) => {
        options.onSpawn?.(95_000);
        options.signal?.addEventListener("abort", () => reject(new Error("carga cancelada")));
      }),
  });
  const loading = manager.acquire("primary").catch((error: unknown) => error);
  await Bun.sleep(10);
  lease.close();
  const started = Date.now();
  await manager.release();
  expect(Date.now() - started).toBeLessThan(1000);
  expect(String(await loading)).toContain("carga cancelada");
});

test("embeddings que não saem da GPU não derrubam o chat: sobe com menos camadas e avisa", async () => {
  const world = createRunWorld();
  const { manager, events } = screen(world, 1001, {
    readFreeVram: async () => 2000,
    makeRoomForChat: async () => {
      throw new Error("lote em andamento");
    },
  });
  await manager.acquire("primary");
  expect(world.started[0]?.gpuLayers).toBe(14);
  expect(events).toContainEqual({
    type: "status",
    message: expect.stringContaining("menos camadas na GPU") as unknown as string,
  });
});

test("com 2 slots, duas telas pedindo modos diferentes não se travam esperando uma à outra", async () => {
  const world = createRunWorld();
  const options = { parallelSlots: 2, switchWaitMs: 3000 };
  const a = screen(world, 1001, options);
  const b = screen(world, 1002, options);
  await a.manager.acquire("primary");
  const leaveA = await a.manager.beginTurn();
  const leaveB = await b.manager.beginTurn();
  const wantsLong = a.manager.acquire("long");
  const wantsStrong = b.manager.acquire("strong");
  const first = await Promise.race([wantsLong.then(() => "a"), wantsStrong.then(() => "b")]);
  if (first === "a") leaveA();
  else leaveB();
  await Promise.all([wantsLong, wantsStrong]);
  expect(world.runningServers()).toBe(1);
  if (first === "a") leaveB();
  else leaveA();
});
