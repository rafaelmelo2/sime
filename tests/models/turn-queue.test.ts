import { expect, test } from "bun:test";
import { createTurnQueue, QueueCancelledError } from "../../src/models/turn-queue.ts";
import { createRunWorld } from "./run-fixtures.ts";

function queueFor(world: ReturnType<typeof createRunWorld>, pid: number) {
  const { registry } = world.instance(pid);
  return createTurnQueue({ registry, slots: () => 1, onWait: () => {}, pollMs: 5 });
}

test("cancelar um chamador na fila não cancela os outros da mesma tela", async () => {
  const world = createRunWorld();
  const other = queueFor(world, 2001);
  const mine = queueFor(world, 2002);
  const leaveOther = await other.enter();
  const cancelled = new AbortController();
  const first = mine.enter(cancelled.signal);
  const second = mine.enter(new AbortController().signal);
  await Bun.sleep(20);
  cancelled.abort();
  await expect(first).rejects.toBeInstanceOf(QueueCancelledError);
  leaveOther();
  const leave = await second;
  expect(mine.othersActive()).toBe(0);
  leave();
});

test("pausar devolve a vez a quem espera e retomar volta ao fim da fila", async () => {
  const world = createRunWorld();
  const a = queueFor(world, 2001);
  const b = queueFor(world, 2002);
  const leaveA = await a.enter();
  let bAdmitted = false;
  const waitingB = b.enter().then((leave) => {
    bAdmitted = true;
    return leave;
  });
  const resumeA = a.pause();
  const leaveB = await waitingB;
  expect(bAdmitted).toBe(true);
  let aBack = false;
  const back = resumeA().then(() => {
    aBack = true;
  });
  await Bun.sleep(20);
  expect(aBack).toBe(false);
  leaveB();
  await back;
  leaveA();
  expect(a.anyTicket()).toBe(false);
});
