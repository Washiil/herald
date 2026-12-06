import { expect, test } from "bun:test";
import { migrate, openDb, Store } from "./index.ts";

test("migrations apply once and are idempotent", () => {
  const db = openDb(":memory:");
  migrate(db); // second run is a no-op
  const { user_version } = db.query("PRAGMA user_version").get() as { user_version: number };
  expect(user_version).toBeGreaterThanOrEqual(2);
  const tables = (db.query("SELECT name FROM sqlite_master WHERE type='table'").all() as { name: string }[]).map((r) => r.name);
  expect(tables).toEqual(expect.arrayContaining(["tasks", "commands", "kv", "usage"]));
});

test("kv round-trips JSON values", () => {
  const store = new Store(openDb(":memory:"));
  store.kvSet("scores", { z: 3 });
  expect(store.kvGet<{ z: number }>("scores")).toEqual({ z: 3 });
  store.kvSet("scores", { z: 4 });
  expect(store.kvGet("scores")).toEqual({ z: 4 });
  expect(store.kvKeys()).toEqual(["scores"]);
  store.kvDelete("scores");
  expect(store.kvGet("scores")).toBeUndefined();
});

test("task state and status persist", () => {
  const store = new Store(openDb(":memory:"));
  store.insertTask({ id: "t1", description: "d", code: "c", commandId: null });
  store.saveTaskState("t1", { left: 6 });
  expect(JSON.parse(store.getTask("t1")!.state)).toEqual({ left: 6 });
  expect(store.activeTasks()).toHaveLength(1);
  store.setTaskStatus("t1", "done");
  expect(store.activeTasks()).toHaveLength(0);
});

test("commands record code and outcome; custom tables are listed", () => {
  const store = new Store(openDb(":memory:"));
  const id = store.insertCommand("chan", "kick Z");
  store.appendCommandCode(id, { tool: "run_code", description: "kick", code: "1" });
  store.finishCommand(id, "ok", "Z is gone");
  const row = store.getCommand(id)!;
  expect(JSON.parse(row.code)).toHaveLength(1);
  expect(row.status).toBe("ok");
  store.db.exec("CREATE TABLE x_bro (user TEXT); CREATE TABLE xylophone (a TEXT);");
  expect(store.customTables()).toEqual(["x_bro"]);
});
