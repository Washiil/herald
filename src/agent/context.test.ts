import { expect, test } from "bun:test";
import type { Requester } from "../court/index.ts";
import { openDb, Store } from "../db/index.ts";
import { followUpLines, requesterLines } from "./context.ts";

const MONARCH: Requester = { id: "m", role: "monarch", name: "Queen" };
const COLDEN: Requester = { id: "c1", role: "courtier", name: "Colden" };
const ZED: Requester = { id: "c2", role: "courtier", name: "Zed" };

function decree(store: Store, userId: string) {
  const id = store.insertCommand({ channelId: "c", text: "ring a bell for Z", userId, messageId: "msg" });
  store.appendCommandCode(id, { tool: "create_task", description: "bell for Z", code: `task.on("messageCreate", ring);` });
  store.finishCommand(id, "ok", "Ringing for Z.");
  store.insertTask({ id: "t1", description: "bell for Z", code: "c", commandId: id });
  return store.getCommand(id)!;
}

test("no follow-up section without a replied decree", () => {
  const store = new Store(openDb(":memory:"));
  expect(followUpLines(null, store, MONARCH)).toEqual([]);
});

test("a follow-up shows the earlier decree, its outcome, its active tasks and its code", () => {
  const store = new Store(openDb(":memory:"));
  const text = followUpLines(decree(store, "c1"), store, MONARCH).join("\n");
  expect(text).toContain(
    `FOLLOW-UP: this command replies to decree #1, "ring a bell for Z", given by user c1. It ended ok: Ringing for Z.`,
  );
  expect(text).toContain("still active: t1 (bell for Z)");
  expect(text).toContain(`task.on("messageCreate", ring);`);
});

test("a courtier sees the code of their own decrees only", () => {
  const store = new Store(openDb(":memory:"));
  const row = decree(store, "c1");
  const own = followUpLines(row, store, COLDEN).join("\n");
  expect(own).toContain("given by the same requester");
  expect(own).toContain(`task.on("messageCreate", ring);`);
  const others = followUpLines(row, store, ZED).join("\n");
  expect(others).not.toContain("task.on");
  expect(others).toContain("only shown to the monarch and whoever gave it");
});

test("a courtier's context names the monarch; the monarch's doesn't repeat itself", () => {
  const monarch = { id: "m", name: "Queen (@queen)" };
  const courtier = requesterLines(COLDEN, monarch).join("\n");
  expect(courtier).toContain("Requested by: Colden (id c1), a COURTIER");
  expect(courtier).toContain("The monarch is Queen (@queen) (id m).");
  expect(requesterLines(MONARCH, monarch)).toEqual(["Requested by: the monarch, Queen (id m)"]);
});
