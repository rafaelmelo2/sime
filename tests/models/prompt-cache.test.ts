import { describe, expect, test } from "bun:test";
import { existsSync, readdirSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  createModelManager,
  type ModelEvent,
  type SlotModel,
} from "../../src/models/model-manager.ts";
import {
  type CacheIdentity,
  cacheIdentityHash,
  conversationFileName,
  prefixFileName,
  pruneCacheBytes,
  pruneCacheFiles,
} from "../../src/models/prompt-cache-files.ts";
import type { SlotClient } from "../../src/models/slot-client.ts";
import type { PromptPrefix } from "../../src/providers/types.ts";
import { makeWorkspace } from "../helpers.ts";
import { createRunWorld } from "./run-fixtures.ts";

const primary: SlotModel = {
  file: "small.gguf",
  contextTokens: 16384,
  gpuLayers: -1,
  requiredMiB: 3200,
  totalLayers: 32,
  sha256: "abc",
};
const identity: CacheIdentity = {
  modelFile: "small.gguf",
  modelSha256: "abc",
  runtimeBuild: "b13146-cuda-12.8",
  ctxCheckpoints: 4,
  contextTokens: 32768,
  kvType: "q8_0",
  kvOffload: true,
  slots: 1,
  mode: "normal",
};
const PREFIX: PromptPrefix = { system: "BASE", tools: [] };

describe("nomes e LRU do cache", () => {
  test("o hash muda com cada campo da identidade e o nome é aceito pelo llama-server", () => {
    const base = cacheIdentityHash(identity);
    const changes: Partial<CacheIdentity>[] = [
      { modelFile: "x.gguf" },
      { modelSha256: "def" },
      { runtimeBuild: "b13147-cuda-12.8" },
      { ctxCheckpoints: 32 },
      { contextTokens: 16384 },
      { kvType: "f16" },
      { kvOffload: false },
      { slots: 2 },
      { mode: "longo" },
    ];
    for (const change of changes)
      expect(cacheIdentityHash({ ...identity, ...change })).not.toBe(base);
    const name = conversationFileName(base, "sessão/../1");
    expect(name).toMatch(/^conv-[0-9a-f]{16}-[0-9a-f]{16}\.bin$/);
    expect(prefixFileName(base, PREFIX)).not.toBe(
      prefixFileName(base, { ...PREFIX, system: "BASE 2" }),
    );
  });

  test("LRU guarda as mais recentes de cada tipo e apaga o resto", () => {
    const dir = makeWorkspace();
    for (let index = 0; index < 7; index++) {
      const file = join(dir, `conv-h-${index}.bin`);
      writeFileSync(file, "kv");
      utimesSync(file, new Date(1000 * index), new Date(1000 * index));
    }
    writeFileSync(join(dir, "prefix-h-0.bin"), "kv");
    expect(pruneCacheFiles(dir, "conv", 5).sort()).toEqual(["conv-h-0.bin", "conv-h-1.bin"]);
    expect(readdirSync(dir).sort()).toEqual([
      "conv-h-2.bin",
      "conv-h-3.bin",
      "conv-h-4.bin",
      "conv-h-5.bin",
      "conv-h-6.bin",
      "prefix-h-0.bin",
    ]);
  });

  test("teto em bytes: apaga os usados há mais tempo, de qualquer tipo, e nunca o recém-salvo", () => {
    const dir = makeWorkspace();
    const files = [
      ["prefix-h-a.bin", 400, 1],
      ["conv-h-a.bin", 300, 2],
      ["conv-h-b.bin", 300, 3],
      ["conv-h-c.bin", 500, 4],
    ] as const;
    for (const [name, bytes, at] of files) {
      writeFileSync(join(dir, name), "x".repeat(bytes));
      utimesSync(join(dir, name), new Date(at * 1000), new Date(at * 1000));
    }
    expect(pruneCacheBytes(dir, 1000, "conv-h-c.bin").sort()).toEqual([
      "conv-h-a.bin",
      "prefix-h-a.bin",
    ]);
    expect(readdirSync(dir).sort()).toEqual(["conv-h-b.bin", "conv-h-c.bin"]);
    expect(pruneCacheBytes(dir, 100, "conv-h-c.bin")).toEqual(["conv-h-b.bin"]);
    expect(readdirSync(dir)).toEqual(["conv-h-c.bin"]);
  });
});

/** Servidor falso: salvar grava o arquivo como o llama-server (0644), restaurar exige o arquivo. */
function fakeSlots(dir: string) {
  const calls: string[] = [];
  const refused = new Set<string>();
  const gate: { warm: Promise<void> } = { warm: Promise.resolve() };
  const kind = (name: string) => name.split("-")[0];
  const client: SlotClient = {
    save: async (_url, name) => {
      calls.push(`save ${kind(name)}`);
      writeFileSync(join(dir, name), "kv", { mode: 0o644 });
    },
    restore: async (_url, name) => {
      calls.push(`restore ${kind(name)}`);
      if (refused.has(kind(name) ?? "") || !existsSync(join(dir, name)))
        throw new Error("Slot restore respondeu HTTP 400: arquivo inválido");
    },
    warm: async () => {
      calls.push("warm");
      await gate.warm;
    },
  };
  return { calls, refused, gate, client };
}

function setup() {
  const world = createRunWorld();
  const dir = join(makeWorkspace(), "prompt");
  const slots = fakeSlots(dir);
  function screen(pid: number) {
    const { registry, lease } = world.instance(pid);
    const events: ModelEvent[] = [];
    const manager = createModelManager({
      binaryPath: "/bin/llama-server",
      modelsDir: "/models",
      logsDir: "/logs",
      models: { primary, long: { ...primary, contextTokens: 131_072, kvOffload: false } },
      registry,
      lease,
      onEvent: (event) => events.push(event),
      readFreeVram: async () => 10_000,
      readAvailableRam: async () => 20_000,
      startServer: world.startServer,
      now: () => world.clock.now,
      checkIntervalMs: 0,
      pollMs: 5,
      idleUnloadMs: 30_000,
      promptCache: {
        dir,
        stateFile: join(world.dir, "chat-slot.json"),
        runtimeBuild: "b1",
        client: slots.client,
      },
    });
    return { manager, events, lease };
  }
  /** Um pedido local como o provedor faz: vez na fila, servidor carregado e slot preparado. */
  async function request(manager: ReturnType<typeof screen>["manager"]) {
    const leave = await manager.beginTurn();
    await manager.acquire("primary");
    await manager.prepareSlot();
    leave();
  }
  return { world, dir, slots, screen, request };
}

const activities = (events: readonly ModelEvent[]) =>
  events.flatMap((event) => (event.type === "turn.activity" ? [event.message] : []));

describe("cache do slot no Model Manager", () => {
  test("o servidor sobe com --slot-save-path na pasta do cache", async () => {
    const { world, dir, screen } = setup();
    await screen(1001).manager.acquire("primary");
    expect(world.started[0]?.slotSavePath).toBe(`${dir}/`);
    expect(statSync(dir).mode & 0o777).toBe(0o700);
  });

  test("repouso salva a conversa antes de desligar; o próximo pedido a restaura", async () => {
    const { world, dir, slots, screen, request } = setup();
    const a = screen(1001);
    a.manager.setConversation("s1", () => null);
    await request(a.manager);
    world.clock.now += 31_000;
    await a.manager.tick();
    expect(world.runningServers()).toBe(0);
    expect(slots.calls).toEqual(["save conv"]);
    const [saved] = readdirSync(dir);
    expect(statSync(join(dir, saved ?? "")).mode & 0o777).toBe(0o600);
    await request(a.manager);
    expect(slots.calls).toEqual(["save conv", "restore conv"]);
    expect(activities(a.events)).toContain("Restaurando a conversa salva");
    // Mesma conversa no slot: o pedido seguinte não restaura de novo.
    await request(a.manager);
    expect(slots.calls).toHaveLength(2);
  });

  test("a última tela saindo salva a conversa antes de desligar", async () => {
    const { world, slots, screen, request } = setup();
    const a = screen(1001);
    a.manager.setConversation("s1", () => null);
    await request(a.manager);
    a.lease.close();
    await a.manager.release();
    expect(world.runningServers()).toBe(0);
    expect(slots.calls).toEqual(["save conv"]);
  });

  test("restauração recusada é ignorada: o arquivo sai e o pedido segue", async () => {
    const { world, dir, slots, screen, request } = setup();
    const a = screen(1001);
    a.manager.setConversation("s1", () => null);
    await request(a.manager);
    world.clock.now += 31_000;
    await a.manager.tick();
    slots.refused.add("conv");
    await request(a.manager);
    expect(slots.calls).toEqual(["save conv", "restore conv"]);
    expect(readdirSync(dir)).toEqual([]);
    expect(world.runningServers()).toBe(1);
  });

  test("duas telas no mesmo servidor: a troca salva a conversa de uma e restaura a da outra", async () => {
    const { slots, screen, request } = setup();
    const a = screen(1001);
    const b = screen(1002);
    a.manager.setConversation("a", () => null);
    b.manager.setConversation("b", () => null);
    await request(a.manager);
    await request(b.manager);
    expect(slots.calls).toEqual(["save conv"]);
    await request(a.manager);
    expect(slots.calls).toEqual(["save conv", "save conv", "restore conv"]);
  });

  test("digitar aquece o prefixo uma vez; o pedido que chega no meio espera e não relê", async () => {
    const { dir, slots, screen } = setup();
    const a = screen(1001);
    a.manager.setConversation("s1", () => PREFIX);
    await a.manager.acquire("primary");
    let release = () => {};
    slots.gate.warm = new Promise((resolve) => {
      release = resolve;
    });
    a.manager.notifyActivity();
    await Bun.sleep(20);
    expect(slots.calls).toEqual(["warm"]);
    const leave = await a.manager.beginTurn();
    let prepared = false;
    const preparing = a.manager.prepareSlot().then(() => {
      prepared = true;
    });
    await Bun.sleep(20);
    expect(prepared).toBe(false);
    release();
    await preparing;
    leave();
    // O slot já tem o prefixo: nada a restaurar para a conversa nova.
    expect(slots.calls).toEqual(["warm", "save prefix"]);
    expect(readdirSync(dir).filter((name) => name.startsWith("prefix-"))).toHaveLength(1);
    a.manager.notifyActivity();
    await Bun.sleep(20);
    expect(slots.calls).toHaveLength(2);
  });

  test("conversa nova restaura o prefixo aquecido no lugar de reler", async () => {
    const { slots, screen, request } = setup();
    const a = screen(1001);
    a.manager.setConversation("s1", () => PREFIX);
    await a.manager.acquire("primary");
    a.manager.notifyActivity();
    await Bun.sleep(20);
    await request(a.manager);
    a.manager.setConversation("s2", () => PREFIX);
    await request(a.manager);
    expect(slots.calls).toEqual(["warm", "save prefix", "save conv", "restore prefix"]);
  });

  test("não aquece com turno em andamento nem quando a conversa tem estado salvo", async () => {
    const { world, slots, screen, request } = setup();
    const a = screen(1001);
    a.manager.setConversation("s1", () => null);
    await request(a.manager);
    world.clock.now += 31_000;
    await a.manager.tick();
    a.manager.setConversation("s1", () => PREFIX);
    a.manager.notifyActivity();
    await a.manager.acquire("primary");
    await Bun.sleep(20);
    expect(slots.calls).toEqual(["save conv"]);
    const leave = await a.manager.beginTurn();
    a.manager.setConversation("s9", () => PREFIX);
    a.manager.notifyActivity();
    await Bun.sleep(20);
    leave();
    expect(slots.calls).toEqual(["save conv"]);
  });

  test("pedido de agente: salva a conversa, aquece o prefixo do agente uma vez e restaura nas próximas", async () => {
    const { dir, slots, screen } = setup();
    const a = screen(1001);
    const agent = { prefix: { system: "AGENTE", tools: [] }, runKey: "tarefa 1" };
    const main = { prefix: PREFIX, runKey: "oi" };
    a.manager.setConversation("s1", () => PREFIX);
    await a.manager.acquire("primary");
    const step = async (use: typeof main) => {
      const leave = await a.manager.beginTurn();
      await a.manager.prepareSlot(undefined, use);
      leave();
    };
    // Sem a pessoa digitar (benchmark), o prefixo da conversa é aquecido na hora e salvo.
    await step(main);
    expect(slots.calls).toEqual(["warm", "save prefix"]);
    await step(agent);
    await step(agent);
    expect(slots.calls.slice(2)).toEqual(["save conv", "warm", "save prefix"]);
    await step(main);
    expect(slots.calls.slice(5)).toEqual(["restore conv"]);
    // Outra execução do mesmo agente começa do prefixo salvo, sem reler.
    await step({ ...agent, runKey: "tarefa 2" });
    expect(slots.calls.slice(6)).toEqual(["save conv", "restore prefix"]);
    expect(readdirSync(dir).filter((name) => name.startsWith("prefix-"))).toHaveLength(2);
  });

  test("modo longo (KV na RAM) não é salvo: o arquivo teria vários GB", async () => {
    const { world, slots, screen } = setup();
    const a = screen(1001);
    a.manager.setConversation("s1", () => null);
    const leave = await a.manager.beginTurn();
    await a.manager.acquire("long");
    await a.manager.prepareSlot();
    leave();
    world.clock.now += 31_000;
    await a.manager.tick();
    expect(world.runningServers()).toBe(0);
    expect(slots.calls).toEqual([]);
  });
});
