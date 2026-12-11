import { expect, test } from "bun:test";
import { readFileSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ProcessIdentity, ProcessOps } from "../../src/models/process-identity.ts";
import { createRunRegistry } from "../../src/models/run-registry.ts";
import { makeWorkspace } from "../helpers.ts";

function processes(pid: number, isAlive: (identity: ProcessIdentity) => boolean): ProcessOps {
  return {
    self: { pid, startTicks: null },
    identify: (target) => ({ pid: target, startTicks: null }),
    isAlive,
    terminate: async () => {},
  };
}

const DEAD = 1;
const LIVE = 2;

test("quebra de trava não apaga a trava viva que outro criou depois do julgamento", () => {
  const dir = join(makeWorkspace(), "run");
  const lockFile = join(dir, "chat.lock");
  const liveLock = JSON.stringify({ pid: LIVE, startTicks: null, token: "vivo" });
  const registry = createRunRegistry({
    dir,
    processes: processes(3, (identity) => {
      // Entre julgar o dono morto e quebrar, outra tela quebra e cria a sua trava viva.
      if (identity.pid === DEAD) writeFileSync(lockFile, liveLock);
      return identity.pid !== DEAD;
    }),
  });
  writeFileSync(lockFile, JSON.stringify({ pid: DEAD, startTicks: null, token: "morto" }));
  expect(registry.tryLock("chat")).toBeNull();
  expect(readFileSync(lockFile, "utf8")).toBe(liveLock);
});

test("unlock não apaga a trava se ela já é de outro dono", () => {
  const dir = join(makeWorkspace(), "run");
  const registry = createRunRegistry({ dir, processes: processes(3, () => true) });
  const unlock = registry.tryLock("chat");
  if (!unlock) throw new Error("trava esperada");
  const other = JSON.stringify({ pid: LIVE, startTicks: null, token: "outro" });
  writeFileSync(join(dir, "chat.lock"), other);
  unlock();
  expect(readFileSync(join(dir, "chat.lock"), "utf8")).toBe(other);
});

test("fila numerada em ordem de chegada entre telas, sem reaproveitar número", async () => {
  const dir = join(makeWorkspace(), "run");
  const a = createRunRegistry({ dir, processes: processes(10, () => true) });
  const b = createRunRegistry({ dir, processes: processes(11, () => true) });
  const first = await a.enqueue();
  a.dequeue(first);
  const second = await b.enqueue();
  const third = await a.enqueue();
  expect(second.name > first.name).toBe(true);
  expect(b.tickets()).toEqual([
    { name: second.name, own: true },
    { name: third.name, own: false },
  ]);
});

test("pasta privada, arquivos 0600 e restos de escrita interrompida apagados", () => {
  const dir = join(makeWorkspace(), "run");
  createRunRegistry({ dir, processes: processes(10, () => true) });
  const leftover = join(dir, "chat-server.json.99.abc.tmp");
  writeFileSync(leftover, "{");
  const old = new Date(Date.now() - 120_000);
  utimesSync(leftover, old, old);
  const registry = createRunRegistry({ dir, processes: processes(10, () => true) });
  expect(() => statSync(leftover)).toThrow();
  registry.writeLease({
    pid: 10,
    startTicks: null,
    embeddingBusy: false,
    chatTurnBusy: false,
    chatActivityAt: 0,
    embeddingActivityAt: 0,
  });
  expect(statSync(dir).mode & 0o777).toBe(0o700);
  expect(statSync(join(dir, "leases", "10.json")).mode & 0o777).toBe(0o600);
});
