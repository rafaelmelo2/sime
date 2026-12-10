import { expect, test } from "bun:test";
import { join } from "node:path";
import { openMemoryStore } from "../../src/memory/memory-store.ts";
import { MemoryStatusSchema } from "../../src/memory/types.ts";
import { makeWorkspace } from "../helpers.ts";

function openStore() {
  return openMemoryStore(join(makeWorkspace(), "memory.db"));
}

test("escopo: global aparece em todo workspace, workspace só no seu", () => {
  const store = openStore();
  store.add({
    scope: "global",
    kind: "preference",
    status: "confirmed",
    text: "Responder em pt-BR",
  });
  store.add({ scope: "workspace", workspace: "/a", kind: "fact", text: "usa parseConfig" });
  store.add({ scope: "workspace", workspace: "/b", kind: "fact", text: "usa parseConfig também" });
  expect(store.list({ workspace: "/a" }).map((m) => m.text)).toEqual([
    "Responder em pt-BR",
    "usa parseConfig",
  ]);
  expect(
    store.search("config parse", { workspace: "/a", limit: 5 }).map((m) => m.workspace),
  ).toEqual(["/a"]);
  store.close();
});

test("escopo inconsistente é rejeitado", () => {
  const store = openStore();
  expect(() => store.add({ scope: "workspace", kind: "fact", text: "x" })).toThrow();
  expect(() => store.add({ scope: "global", workspace: "/a", kind: "fact", text: "x" })).toThrow();
  store.close();
});

test("status: stale some por padrão e volta com includeStale; busca respeita", () => {
  const store = openStore();
  const memory = store.add({ scope: "global", kind: "fact", text: "porta 8080" });
  expect(memory.status).toBe("inferred");
  const stale = store.updateStatus(memory.id, "stale");
  expect(stale.status).toBe("stale");
  expect(store.list({ workspace: "/a" })).toEqual([]);
  expect(store.list({ workspace: "/a", includeStale: true }).length).toBe(1);
  expect(store.search("porta", { workspace: "/a", limit: 5 })).toEqual([]);
  expect(() => MemoryStatusSchema.parse("velha")).toThrow();
  store.close();
});

test("updateText reindexa a busca", () => {
  const store = openStore();
  const memory = store.add({ scope: "global", kind: "note", text: "alpha" });
  store.updateText(memory.id, "beta");
  expect(store.search("alpha", { workspace: "/a", limit: 5 })).toEqual([]);
  expect(store.search("beta", { workspace: "/a", limit: 5 }).length).toBe(1);
  store.close();
});

test("remoção e id inexistente", () => {
  const store = openStore();
  const memory = store.add({ scope: "global", kind: "note", text: "temporária" });
  store.remove(memory.id);
  expect(store.list({ workspace: "/a", includeStale: true })).toEqual([]);
  expect(store.search("temporária", { workspace: "/a", limit: 5 })).toEqual([]);
  expect(() => store.remove(999)).toThrow(/999/);
  expect(() => store.updateStatus(999, "confirmed")).toThrow(/999/);
  store.close();
});

test("listForPrompt: só confirmed, preferências e decisões primeiro", () => {
  const store = openStore();
  store.add({ scope: "global", kind: "fact", status: "confirmed", text: "fato" });
  store.add({ scope: "global", kind: "preference", status: "confirmed", text: "pref" });
  store.add({ scope: "global", kind: "decision", status: "inferred", text: "inferida" });
  const texts = store.listForPrompt("/a", 10).map((m) => m.text);
  expect(texts).toEqual(["pref", "fato"]);
  store.close();
});
