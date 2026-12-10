import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createSqliteSessionStore } from "../../src/sessions/sqlite-store.ts";
import type { SessionStore } from "../../src/sessions/types.ts";

describe("createSqliteSessionStore", () => {
  let directory: string;
  let store: SessionStore;

  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), "sime-store-"));
    store = createSqliteSessionStore(join(directory, "nested", "sime.db"));
  });

  afterEach(() => {
    store.close();
    rmSync(directory, { recursive: true, force: true });
  });

  test("cria sessão com título vazio e id único", () => {
    const first = store.createSession("/ws");
    const second = store.createSession("/ws");
    expect(first.id).not.toBe(second.id);
    expect(first.title).toBe("");
  });

  test("append numera eventos e readEvents devolve na ordem", () => {
    const session = store.createSession("/ws");
    store.append(session.id, { type: "user.message", text: "oi" });
    store.append(session.id, { type: "status", message: "ok" });
    const events = store.readEvents(session.id);
    expect(events.map((stored) => stored.sequence)).toEqual([1, 2]);
    expect(events[0]?.event).toEqual({ type: "user.message", text: "oi" });
  });

  test("título vem da primeira user.message, cortado, e não muda depois", () => {
    const session = store.createSession("/ws");
    store.append(session.id, { type: "user.message", text: "a".repeat(200) });
    store.append(session.id, { type: "user.message", text: "outra" });
    const [summary] = store.listSessions("/ws", 10);
    expect(summary?.title.length).toBeLessThanOrEqual(60);
    expect(summary?.title.startsWith("aaa")).toBe(true);
  });

  test("listSessions filtra por workspace, ordena por updated_at e limita", async () => {
    const older = store.createSession("/ws");
    const newer = store.createSession("/ws");
    store.createSession("/outro");
    await Bun.sleep(5);
    store.append(older.id, { type: "status", message: "x" });
    const listed = store.listSessions("/ws", 10);
    expect(listed.map((summary) => summary.id)).toEqual([older.id, newer.id]);
    expect(store.listSessions("/ws", 1)).toHaveLength(1);
  });
});
