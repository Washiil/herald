import { expect, test } from "bun:test";
import { EventEmitter } from "node:events";
import { acting, currentChain, dismissCourtier } from "../../court/index.ts";
import { openDb, Store } from "../../db/index.ts";
import { bus } from "../../util/events.ts";
import { commandPhrase } from "./commands.ts";
import { TaskManager } from "./index.ts";

/** Herald's own commands here, by their usage, with the commands each takes: three of the real ones. */
const BUILTINS: [usage: string, takes: RegExp][] = [
  ["tasks", /^tasks$/i],
  ["add <name> to the court", /^add\s+(.+?)\s+to\s+the\s+court$/i],
  ["block #channel", /^block\s+(channel\s+\S+|#\S+)$/i],
];

/**
 * A manager whose tasks run as their owners the way Herald's do, every task with `ctx`, beside BUILTINS. `start` adds a
 * task in g1 unless told otherwise; `command` has the task whose command `text` is answer `message`, and says which task
 * that was.
 */
function setup(ctx: object, store = new Store(openDb(":memory:"))) {
  const failed: string[] = [];
  const manager = new TaskManager({
    client: new EventEmitter(),
    store,
    botId: () => "bot",
    taskCtx: async () => ctx,
    runAs: (row, fn) => (row.owner_id ? acting.run({ id: row.owner_id, role: "courtier", name: row.owner_id }, fn) : fn()),
    builtinUsage: (text) => BUILTINS.find(([, takes]) => takes.test(text))?.[0] ?? null,
    onFailure: (row) => void failed.push(row.id),
  });
  const make = (code: string, guildId: string | null = "g1", ownerId?: string) =>
    manager.create({ description: "d", code, commandId: null, ctx, guildId, ownerId });
  const start = async (code: string, { guildId = "g1", ownerId }: { guildId?: string | null; ownerId?: string } = {}) =>
    (await make(code, guildId, ownerId)).id;
  const command = async (text: string, guildId: string | null = "g1", message: object = { id: "m1" }) => {
    const claimed = manager.claimFor(text, guildId);
    await claimed?.answer(message);
    return claimed?.taskId ?? null;
  };
  return { store, manager, make, start, command, failed };
}

/** Why a phrase is held by another task, as the claim that fails says. */
const heldBy = (phrase: string, id: string) => `"${phrase}" is task ${id}'s command already: pick another phrase.`;

test("a command is a phrase's when it is the phrase or starts with it and a space, whatever the case and spacing; the longest wins, and the rest comes as typed", async () => {
  const ctx = { heard: [] as unknown[] };
  const { manager, start, command } = setup(ctx);
  const id = await start(`
    task.command("quote", (m, rest) => ctx.heard.push(["quote", m.id, rest]));
    task.command("Quote   ADD", (m, rest) => ctx.heard.push(["quote add", m.id, rest]));`);
  expect(await command("quote")).toBe(id);
  expect(await command("QUOTE  of the Day")).toBe(id);
  expect(await command("quote add  Hello   World\nsecond line ")).toBe(id);
  expect(await command("Quote\nAdd")).toBe(id);
  expect(ctx.heard).toEqual([
    ["quote", "m1", ""],
    ["quote", "m1", "of the Day"],
    ["quote add", "m1", "Hello   World\nsecond line"],
    ["quote add", "m1", ""],
  ]);
  for (const other of ["quoted", "quote!", "a quote", "quo", ""]) expect(manager.claimFor(other, "g1")).toBeNull();
  expect(manager.pulse(id)!.commands).toEqual(["quote", "quote add"]);
  expect(manager.list()).toEqual([expect.objectContaining({ id, commands: ["quote", "quote add"] })]);
});

/** The typographic apostrophes phones type for ', and an e with an acute accent typed as two characters, or as one. */
const RIGHT_QUOTE = String.fromCharCode(0x2019);
const LEFT_QUOTE = String.fromCharCode(0x2018);
const CAFE_DECOMPOSED = `cafe${String.fromCharCode(0x301)}`;
const CAFE_COMPOSED = CAFE_DECOMPOSED.normalize("NFC");

test("typographic apostrophes and Unicode's form don't matter, whichever side has them; nothing else is loosened", async () => {
  const ctx = { heard: [] as unknown[] };
  const { manager, start, command } = setup(ctx);
  const id = await start(`
    task.command("What${RIGHT_QUOTE}s up", (m, rest) => ctx.heard.push(["what's up", rest]));
    task.command("${CAFE_DECOMPOSED}", (m, rest) => ctx.heard.push(["cafe", rest]));`);
  expect(manager.pulse(id)!.commands).toEqual(["what's up", CAFE_COMPOSED]); // kept with ' and composed
  for (const typed of ["what's up", `WHAT${RIGHT_QUOTE}S up doc`, `what${LEFT_QUOTE}s up`]) expect(await command(typed)).toBe(id);
  expect(await command(`${CAFE_COMPOSED.toUpperCase()} au lait`)).toBe(id);
  expect(await command(`${CAFE_DECOMPOSED} noir`)).toBe(id);
  expect(ctx.heard).toEqual([
    ["what's up", ""],
    ["what's up", "doc"],
    ["what's up", ""],
    ["cafe", "au lait"],
    ["cafe", "noir"],
  ]);
  for (const other of ["whats up", "what's up?", "what`s up", "cafe"]) expect(manager.claimFor(other, "g1")).toBeNull();
});

test("a phrase is 1 to 64 characters, words of letters, digits and ' - _ . ! ?, and a task claims at most 16, each once", async () => {
  expect([commandPhrase("  Roll   D20 "), commandPhrase("こんにちは 世界"), commandPhrase("8-ball!")]).toEqual([
    "roll d20",
    "こんにちは 世界",
    "8-ball!",
  ]);
  const ctx = {
    results: [] as string[],
    tries(fn: () => void) {
      try {
        fn();
        ctx.results.push("ok");
      } catch (err) {
        ctx.results.push((err as Error).message);
      }
    },
  };
  const { manager, start } = setup(ctx);
  const id = await start(`
    ctx.tries(() => task.command("${"k".repeat(64)}", () => {}));
    ctx.tries(() => task.command("Café   d'été", () => {}));
    ctx.tries(() => task.command("CAFÉ D'ÉTÉ", () => {}));
    ctx.tries(() => task.command("   ", () => {}));
    ctx.tries(() => task.command("${"k".repeat(65)}", () => {}));
    ctx.tries(() => task.command("ping <@123>", () => {}));
    ctx.tries(() => task.command(7, () => {}));
    for (let i = 0; i < 14; i++) ctx.tries(() => task.command("n" + i, () => {}));
    ctx.tries(() => task.command("one more", () => {}));`);
  const rule = "task.command takes a phrase of 1 to 64 characters: words of letters, digits, ' - _ . ! or ?, apart by spaces";
  expect(ctx.results.slice(0, 7)).toEqual([
    "ok",
    "ok",
    `This task claims "café d'été" already.`,
    `${rule}: got "   ".`,
    `${rule}: got "${"k".repeat(65)}".`,
    `${rule}: got "ping <@123>".`,
    `${rule}: got number.`,
  ]);
  expect(ctx.results.slice(7)).toEqual([...Array(14).fill("ok"), "A task claims at most 16 commands."]);
  expect(manager.pulse(id)!.commands).toHaveLength(16);
});

test("a phrase is one task's at a time in a server: another's setup fails, naming the holder; another server's task may claim it, a task of no server may not", async () => {
  const { store, manager, make, start, command } = setup({});
  const first = await start(`task.command("roll", () => {});`);
  const second = await make(`task.command("Roll", () => {});`);
  expect(second.result.error!.message).toBe(heldBy("roll", first));
  expect([store.getTask(second.id)!.status, manager.has(second.id)]).toEqual(["error", false]);
  const elsewhere = await start(`task.command("roll", () => {});`, { guildId: "g2" });
  expect((await make(`task.command("roll", () => {});`, null)).result.error!.message).toBe(heldBy("roll", first));
  expect([await command("roll", "g1"), await command("roll", "g2"), await command("roll", "g3")]).toEqual([first, elsewhere, null]);
});

test("a command is one task's at most: no task may claim a phrase that starts with, or begins, another's in its server", async () => {
  const { make, start, command } = setup({});
  const overlaps = (phrase: string, held: string, id: string) =>
    `"${phrase}" overlaps "${held}", task ${id}'s command (one starts with the other): pick another phrase.`;
  const quotes = await start(`task.command("quote", () => {});`);
  expect((await make(`task.command("quote add", () => {});`)).result.error!.message).toBe(overlaps("quote add", "quote", quotes));
  const random = await start(`task.command("random quote", () => {});`);
  expect((await make(`task.command("random", () => {});`)).result.error!.message).toBe(overlaps("random", "random quote", random));
  // A word that only starts the same letters is no overlap, nor is another server's task.
  const quotes2 = await start(`task.command("quotes", () => {});`);
  const elsewhere = await start(`task.command("quote add", () => {});`, { guildId: "g2" });
  expect([await command("quote add hi"), await command("quotes"), await command("quote add hi", "g2")]).toEqual([
    quotes,
    quotes2,
    elsewhere,
  ]);
});

test("Herald's own commands come first: a phrase one takes can't be claimed, and a command one takes is no task's, though it starts with a phrase claimed", async () => {
  const { make, start, command } = setup({});
  expect((await make(`task.command("TASKS", () => {});`)).result.error!.message).toBe(
    '"tasks" is Herald\'s own command (`tasks`), which no task may claim: pick another phrase.',
  );
  const quotes = await start(`task.command("add quote", () => {});`);
  expect([await command("add quote Long live the queen"), await command("add quote to the court")]).toEqual([quotes, null]);
});

test("a built-in's command is no task's as the claim reads it either, since normalising can only make a built-in's pattern match more", async () => {
  const { start, command } = setup({});
  const KELVIN = String.fromCharCode(0x212a); // a K that NFC makes the letter K
  const blocks = await start(`task.command("block channel", () => {});`);
  expect(await command("block channel")).toBe(blocks); // `block #channel` wants a name after it
  expect(await command(`bloc${KELVIN} channel`)).toBe(blocks);
  expect(await command(`bloc${KELVIN} channel general`)).toBeNull(); // the built-in's, though its pattern doesn't match it as typed
});

/** A word of `length` UTF-16 units that NFC takes long over: a letter, then combining marks out of their canonical order. */
const markRun = (length: number) => `a${String.fromCharCode(0x301).repeat(length / 2)}${String.fromCharCode(0x316).repeat(length / 2 - 1)}`;

test("finding a command's phrase costs what its first words do, whatever follows them and however many phrases are claimed", async () => {
  const { manager, start } = setup({});
  for (let i = 0; i < 10; i++) await start(Array.from({ length: 16 }, (_, j) => `task.command("roll${i} x${j}", () => {});`).join("\n"));
  const marks = markRun(4000);
  const started = performance.now();
  for (const text of [marks, `roll0 ${marks}`, `roll0 x0 ${marks}`, `roll0 x0 ${marks} ${marks}`]) manager.claimFor(text, "g1");
  expect(performance.now() - started).toBeLessThan(50); // seconds, when each claim normalised each word it compared
  expect([manager.claimFor(marks, "g1"), manager.claimFor(`roll0 ${marks}`, "g1")]).toEqual([null, null]);
  expect(manager.claimFor(`roll0 x0 ${marks}`, "g1")?.taskId).toBe(manager.list()[0]!.id); // the long word is only the rest

  // A word as long as a phrase's word may be is still read, typed in its longest form (a letter and its accent apart).
  const accented = String.fromCharCode(0xe9).repeat(64);
  const long = await start(`task.command("${accented}", () => {});`);
  expect(manager.claimFor(`e${String.fromCharCode(0x301)}`.repeat(64), "g1")?.taskId).toBe(long);
  // NFC's tightest squeeze, 4 units into one: 64 alphas with three marks each (U+1F82), typed with the marks apart, are 256
  // units, the most a typed word may be and still be read; one more mark and it isn't.
  const alphas = await start(`task.command("${String.fromCharCode(0x1f82).repeat(64)}", () => {});`);
  const typed = String.fromCharCode(0x3b1, 0x313, 0x300, 0x345).repeat(64); // alpha, psili, varia, ypogegrammeni
  expect(typed.length).toBe(256);
  expect(manager.claimFor(typed, "g1")?.taskId).toBe(alphas);
  expect(manager.claimFor(`${typed}${String.fromCharCode(0x301)}`, "g1")).toBeNull();
});

test("a task's phrases are free again once its setup fails, or it's cancelled, finishes, is switched off after failing, its courtier is dismissed, or it's paused", async () => {
  const { store, manager, make, start, command, failed } = setup({});
  const code = `task.command("roll", (m) => { if (m.done) task.done(); if (m.fail) throw new Error("bad roll"); });`;
  const broken = await make(`${code} throw new Error("bad setup");`); // claims, then fails
  expect([broken.result.ok, manager.claimFor("roll", "g1")]).toEqual([false, null]);

  const cancelled = await start(code);
  manager.cancel(cancelled);
  expect(manager.claimFor("roll", "g1")).toBeNull();

  const finished = await start(code);
  await command("roll", "g1", { done: true });
  expect([store.getTask(finished)!.status, manager.claimFor("roll", "g1")]).toEqual(["done", null]);

  const failing = await start(code);
  for (let i = 0; i < 5; i++) await command("roll", "g1", { fail: true });
  expect([store.getTask(failing)!.status, failed, manager.claimFor("roll", "g1")]).toEqual(["error", [failing], null]);

  store.addCourtier("c1", "Colden");
  const theirs = await start(code, { ownerId: "c1" });
  expect(dismissCourtier({ store, tasks: manager }, "c1")).toBe(1);
  expect([store.getTask(theirs)!.status, manager.claimFor("roll", "g1")]).toEqual(["cancelled", null]);

  await start(code);
  manager.pauseAll();
  expect(manager.claimFor("roll", "g1")).toBeNull();
});

test("a dormant task holds no phrase; at boot, of two tasks claiming one, the older keeps it and the newer fails to restore, naming it", async () => {
  const code = `task.command("roll", () => {});`;
  const first = setup({});
  const older = await first.start(code);
  first.manager.pauseAll();
  // Started again in safe mode: the older is dormant and claims nothing, so a new task may claim its phrase.
  const safe = setup({}, first.store);
  const newer = await safe.start(code);
  expect(await safe.command("roll")).toBe(newer);
  safe.manager.pauseAll();
  first.store.db.query("UPDATE tasks SET created_at = 1 WHERE id = ?").run(older); // (both may have been made in one ms)

  const booted = setup({}, first.store);
  const { restored, failed } = await booted.manager.restoreAll();
  expect([restored, failed.map((f) => [f.row.id, f.error])]).toEqual([1, [[newer, heldBy("roll", older)]]]);
  expect([await booted.command("roll"), first.store.getTask(newer)!.status]).toEqual([older, "error"]);
});

test("an update's commands replace the old code's; a failed one puts them back, and they stay the task's throughout, so no other task takes one meanwhile", async () => {
  let open!: () => void;
  const ctx = { heard: [] as string[], gate: new Promise<void>((resolve) => (open = resolve)) };
  const { manager, make, start, command } = setup(ctx);
  const id = await start(`task.command("roll", () => ctx.heard.push("old roll")); task.command("flip", () => ctx.heard.push("old flip"));`);
  const v2 = `task.command("roll", () => ctx.heard.push("new roll")); task.command("dice", () => ctx.heard.push("new dice"));`;
  expect((await manager.update(id, { code: v2 }))!.rolledBack).toBe(false);
  expect([await command("roll"), await command("dice"), await command("flip")]).toEqual([id, id, null]); // flip went with the old code
  expect(ctx.heard).toEqual(["new roll", "new dice"]);
  expect(manager.pulse(id)!.commands).toEqual(["roll", "dice"]);

  // A bad update that waits part way through its setup: meanwhile the task's commands are still its own, so another task
  // can't claim one, and one given then is missed (no code of the task answers it) rather than anyone else's.
  ctx.heard.length = 0;
  const updating = manager.update(id, { code: `await ctx.gate; throw new Error("bad edit");` });
  expect((await make(`task.command("dice", () => {});`)).result.error!.message).toBe(heldBy("dice", id));
  expect(await command("dice")).toBe(id);
  expect(ctx.heard).toEqual([]);
  open();
  expect((await updating)!.rolledBack).toBe(true);
  expect([await command("roll"), await command("dice")]).toEqual([id, id]);
  expect(ctx.heard).toEqual(["new roll", "new dice"]);

  // An update claiming a phrase another task holds fails, naming it, and the task keeps its own.
  const other = await start(`task.command("coin", () => {});`);
  const taken = await manager.update(id, { code: `task.command("coin", () => {});` });
  expect([taken!.rolledBack, taken!.result.error!.message]).toEqual([true, heldBy("coin", other)]);
  expect(manager.pulse(id)!.commands).toEqual(["roll", "dice"]);
});

test("a command's handler is a run of its task like any other: as its owner, starting a chain, its state saved, its failures counted, its console its own, and free to issue a decree", async () => {
  const ctx = {
    seen: [] as unknown[],
    who: () => acting.getStore()?.id ?? null,
    hops: () => currentChain().depth,
    mayDecree: (_id: string) => false,
  };
  const { store, manager, start, command } = setup(ctx);
  ctx.mayDecree = (id) => manager.handlerOf(id) !== null; // what ctx.decree asks first
  const lines: unknown[] = [];
  const off = bus.on("log", (e) => void (e.text.startsWith("counted") && lines.push([e.scope, e.text])));
  const id = await start(
    `task.state.n ??= 0;
     task.command("count", (m, rest) => {
       task.state.n++;
       console.log("counted for", m.author.id);
       ctx.seen.push([ctx.who(), ctx.hops(), ctx.mayDecree(task.id), rest]);
       if (rest === "wrong") throw new Error("can't count that");
     });`,
    { ownerId: "c1" },
  );
  await command("count up", "g1", { author: { id: "z" } });
  await command("count wrong", "g1", { author: { id: "z" } });
  off();
  expect(ctx.seen).toEqual([
    ["c1", 0, true, "up"],
    ["c1", 0, true, "wrong"],
  ]);
  const row = store.getTask(id)!;
  expect([row.runs, JSON.parse(row.state), row.last_error]).toEqual([2, { n: 1 }, "Error: can't count that"]); // a failed run saves nothing
  expect(manager.list()[0]!.failures).toBe(1);
  expect(lines).toEqual([
    [`task ${id}`, "counted for z"],
    [`task ${id}`, "counted for z"],
  ]);
});
