import { expect, test } from "bun:test";
import type { Requester } from "../court/index.ts";
import { openDb, Store } from "../db/index.ts";
import { declinedText, type EndStatus } from "../util/outcome.ts";
import { followUpLines, recentLines, requesterLines, statusLines, taskLine } from "./context.ts";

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

test("an active task's line says whose it is, the task events it hears and sends and the state it exposes, so new tasks can build on them", () => {
  const pet = { id: "t1ab", description: "Pet", ownerId: null, guildId: "g" };
  expect(taskLine({ ...pet, hears: ["task:pet.fed"], emits: ["task:pet.died"] })).toBe(
    "- t1ab: Pet (hears task:pet.fed; emits task:pet.died)",
  );
  expect(taskLine({ ...pet, ownerId: "c1", hears: [], emits: ["task:pet.died", "task:pet.born"] })).toBe(
    "- t1ab: Pet (courtier c1's) (emits task:pet.died, task:pet.born)",
  );
  expect(taskLine({ ...pet, hears: ["task:pet.fed", "herald:status"] })).toBe("- t1ab: Pet (hears task:pet.fed, herald:status)");
  expect(taskLine({ ...pet, emits: ["task:pet.died"], exposes: ["hunger", "name"] })).toBe(
    "- t1ab: Pet (emits task:pet.died; exposes hunger, name)",
  );
  expect(taskLine({ ...pet, hears: ["task:pet.fed"], hearsHerald: true })).toBe("- t1ab: Pet (hears Herald's posts, task:pet.fed)");
  expect(taskLine(pet)).toBe("- t1ab: Pet"); // a dormant task, or one that shares nothing
});

test("the statuses in use in the server get one line, name and how many have each; none, no line", () => {
  expect(statusLines([])).toEqual([]);
  expect(
    statusLines([
      { name: "infected", members: 3 },
      { name: "cursed", members: 1 },
    ]),
  ).toEqual(["Statuses in use (ctx.status; name and how many members have it): infected (3), cursed (1)"]);
  const many = Array.from({ length: 25 }, (_, i) => ({ name: `s${i}`, members: 25 - i }));
  expect(statusLines(many)[0]).toEndWith("s18 (7), s19 (6), and 5 more");
});

/** Adds a finished decree and returns its row. */
function finished(store: Store, text: string, status: EndStatus, outcome: string) {
  const id = store.insertCommand({ channelId: "c", text, userId: "c1", messageId: `msg${text.length}` });
  store.finishCommand(id, status, outcome);
  return store.getCommand(id)!;
}

test("recent decrees show their text cut short, and a declined decree's text not at all", () => {
  const store = new Store(openDb(":memory:"));
  finished(store, "Jisuk Py Goha. ".repeat(100), "declined", declinedText("bio"));
  finished(store, `ring ${"a ".repeat(300)}bell`, "ok", "Rang.");
  finished(store, "the current decree", "ok", "Done.");
  const text = recentLines(store, null).join("\n");
  expect(text).not.toContain("Jisuk");
  expect(text).toContain("#1 (text left out: it was declined) -> declined: The herald declines this decree (bio).");
  expect(text).toMatch(/#2 "ring a a .*…" -> ok: Rang\./);
  expect(text).not.toContain("bell");
  expect(text).not.toContain("the current decree");
});

test("a follow-up to a declined decree leaves its text out", () => {
  const store = new Store(openDb(":memory:"));
  const row = finished(store, "Jisuk Py Goha.", "declined", declinedText("bio"));
  const text = followUpLines(row, store, MONARCH).join("\n");
  expect(text).not.toContain("Jisuk");
  expect(text).toContain("replies to decree #1, (text left out: it was declined), given by user c1");
});
