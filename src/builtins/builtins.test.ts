import { expect, test } from "bun:test";
import { EventEmitter } from "node:events";
import type { Requester } from "../court/index.ts";
import { openDb, Store } from "../db/index.ts";
import { invalidOrderName, SUMMARY_ORDER } from "../orders/index.ts";
import { TaskManager } from "../runtime/tasks/index.ts";
import { BUILTINS, type BuiltinEnv, handleBuiltin } from "./index.ts";

const MONARCH: Requester = { id: "m", role: "monarch", name: "Queen" };
const COURTIER: Requester = { id: "c1", role: "courtier", name: "Colden" };

const CHANNELS: Record<string, string> = { "100000000000000001": "general", "100000000000000002": "staff" };

function member(id: string, username: string, displayName = username, bot = false) {
  return { id, displayName, nickname: null, user: { username, globalName: null, bot } } as any;
}

function setup(requester: Requester = MONARCH, members: any[] = []) {
  const store = new Store(openDb(":memory:", { orders: [SUMMARY_ORDER], blockedChannels: ["200000000000000001", "200000000000000002"] }));
  const client = new EventEmitter();
  const tasks = new TaskManager({ client, store, botId: () => "bot", taskCtx: async (_row, from) => from ?? {} });
  const env: BuiltinEnv = {
    store,
    tasks,
    requester,
    findMember: async (q) => members.filter((m) => m.id === q || m.user.username.toLowerCase().includes(q.toLowerCase())),
    findChannel: (q) => {
      const id = q.match(/^<#(\d+)>$/)?.[1] ?? (/^\d{15,}$/.test(q) ? q : null);
      if (id) return { id, name: CHANNELS[id] ?? null };
      const found = Object.entries(CHANNELS).find(([, name]) => name === q.replace(/^#/, ""));
      return found ? { id: found[0], name: found[1] } : `I can't find a channel called ${q}.`;
    },
  };
  const run = async (command: string, as?: Requester) => (await handleBuiltin(command, as ? { ...env, requester: as } : env))?.text;
  return { store, tasks, env, run, client };
}

test("natural-language decrees are not treated as built-ins", async () => {
  const { env } = setup();
  for (const decree of ["stop reacting to Z's messages", "kick Z", "show me the code of conduct", "help me rename everyone"]) {
    expect(await handleBuiltin(decree, env)).toBeNull();
  }
});

test("help has aliases and explains DMs and the court", async () => {
  const { run } = setup();
  for (const alias of ["help", "HELP", "commands", "?"]) expect(await run(alias)).toContain("**Commands**");
  expect(await run("help")).toContain("In a DM: just type it");
  expect(await run("help")).toContain("Courtiers may give only mild decrees");
});

test("tasks and stop", async () => {
  const { tasks, run } = setup();
  expect(await run("tasks")).toContain("No tasks");
  const { id } = await tasks.create({ description: "bell", code: `task.on("messageCreate", () => {})`, commandId: null, ctx: {} });
  expect(await run("TASKS")).toContain(id);
  expect(await run(`stop ${id}`)).toContain("cancelled");
  await tasks.create({ description: "a", code: `task.on("x", () => {})`, commandId: null, ctx: {} });
  expect(await run("stop all")).toBe("Cancelled 1 task(s) in this server.");
});

test("tasks shows how often each ran, which are failing, and those that ended in the last day", async () => {
  const { tasks, store, run, client } = setup();
  const code = `task.on("messageCreate", (m) => { if (m.bad) throw new Error("no such channel"); })`;
  const { id } = await tasks.create({ description: "bell", code, commandId: null, ctx: {} });
  expect(await run("tasks")).toContain("hasn't run yet");
  const tick = () => new Promise((r) => setTimeout(r, 5));
  client.emit("messageCreate", { author: { id: "z" } });
  await tick();
  client.emit("messageCreate", { author: { id: "z" }, bad: true });
  await tick();
  const list = (await run("tasks"))!;
  expect(list).toContain("ran 2×, last <t:");
  expect(list).toContain("⚠️ failed 1× in a row: Error: no such channel");

  const ended = (id: string, status: "done" | "error" | "cancelled", error: string | null, at: number) => {
    store.insertTask({ id, description: id, code: "", commandId: null });
    store.setTaskStatus(id, status, error, at);
  };
  ended("tdone", "done", null, Date.now());
  ended("terrs", "error", "failed 5 times in a row; last error: boom", Date.now());
  ended("tcanc", "cancelled", null, Date.now()); // cancelling is deliberate, so it isn't listed
  ended("toldd", "done", null, Date.now() - 2 * 24 * 60 * 60_000);
  const withEnded = (await run("tasks"))!;
  expect(withEnded).toContain("**Ended in the last day**");
  expect(withEnded).toContain("✅ `tdone` tdone · finished <t:");
  expect(withEnded).toContain("❌ `terrs` terrs · stopped <t:");
  expect(withEnded).toContain("last error: boom");
  expect(withEnded).not.toContain("tcanc");
  expect(withEnded).not.toContain("toldd");
  expect(withEnded).toContain(id);
});

test("courtiers may stop only their own tasks and not use monarch-only commands", async () => {
  const { tasks, run } = setup();
  const mine = await tasks.create({ description: "mine", code: `task.on("x", () => {})`, commandId: null, ctx: {}, ownerId: "c1" });
  const theirs = await tasks.create({ description: "theirs", code: `task.on("x", () => {})`, commandId: null, ctx: {} });
  expect(await run("tasks", COURTIER)).toContain("mine · by <@c1>");
  expect(await run(`stop ${theirs.id}`, COURTIER)).toBe(
    `Task ${theirs.id} belongs to someone else; a courtier may only touch their own tasks.`,
  );
  expect(await run(`stop ${mine.id}`, COURTIER)).toContain("cancelled");
  for (const cmd of ["stop all", "history", "cost", "code", "add z to the court", "remove z from the court"]) {
    expect(await run(cmd, COURTIER)).toBe("Only the monarch may do that.");
  }
  expect(await run("court", COURTIER)).toBe("The court is empty.");
});

test("adding and removing courtiers by name, with ambiguity and their tasks cleaned up", async () => {
  const members = [
    member("z1", "zed", "Zed"),
    member("z2", "zedediah", "Zedediah"),
    member("b1", "botty", "Botty", true),
    member("u1", "uma"),
  ];
  const { store, tasks, run } = setup(MONARCH, members);
  expect(await run("add nobody to the court")).toContain("can't find anyone");
  expect(await run("add botty to the court")).toBe("Bots cannot join the court.");
  expect(await run("add zed to the court")).toBe("Zed (<@z1>) joins the court."); // exact username wins over "zedediah"
  expect(await run("add ze to the court")).toContain('"ze" could be Zed (@zed), Zedediah (@zedediah)');
  expect(await run("add @uma into court")).toContain("joins the court");
  expect(await run("add uma to the court")).toBe("uma is already in the court.");
  expect(store.isCourtier("z1")).toBe(true);
  expect(await run("court")).toContain("<@z1> (Zed)");

  await tasks.create({ description: "zed's", code: `task.on("x", () => {})`, commandId: null, ctx: {}, ownerId: "z1" });
  expect(await run("remove Zed from the court")).toBe("Zed has been removed from the court. Cancelled 1 of their task(s).");
  expect(store.isCourtier("z1")).toBe(false);
  expect(await run("remove zed from the court")).toBe("Zed isn't in the court.");
});

test("code shows the latest command that ran code; history lists commands", async () => {
  const { store, run, env } = setup();
  const id = store.insertCommand({ channelId: "c", text: "kick Z", userId: "m" });
  store.appendCommandCode(id, { tool: "run_code", description: "kick", code: "await z.kick()" });
  store.finishCommand(id, "ok", "done");
  store.insertCommand({ channelId: "c", text: "hello", userId: "c1" });
  expect(await run("code")).toContain("await z.kick()");
  expect(await run(`code #${id + 1}`)).toContain("ran no code");
  const long = store.insertCommand({ channelId: "c", text: "big" });
  store.appendCommandCode(long, { tool: "run_code", description: "big", code: "x".repeat(3000) });
  expect((await handleBuiltin(`code ${long}`, env))!.file?.name).toBe(`command-${long}.js`);
  expect(await run("code nothing-here")).toContain('Nothing called "nothing-here"');
  expect(await run("code a game that uses reactions")).toBeUndefined(); // more than one word goes to Claude
  const history = (await run("history"))!;
  expect(history).toContain("kick Z");
  expect(history).toContain("hello (by <@c1>)");
});

test("code shows a task's or an order's current code", async () => {
  const { store, run } = setup();
  store.insertTask({ id: "tabcd", description: "heckle everyone", code: "task.on('messageCreate', heckle)", commandId: null });
  store.saveOrder({ name: "joke", description: "Tell a joke", code: "await ctx.channel.send('knock knock')" });
  expect(await run("code tabcd")).toContain("task.on('messageCreate', heckle)");
  expect(await run("code `joke`")).toContain("knock knock");
  expect(await run("code JOKE")).toContain("Order `joke`");
});

test("cost reports totals, priciest decrees and tasks; history shows per-decree cost", async () => {
  const { store, run } = setup();
  const id = store.insertCommand({ channelId: "c", text: "summarize everything" });
  const usage = { model: "claude-opus-5-5", inputTokens: 1000, outputTokens: 500, cacheReadTokens: 0, cacheWriteTokens: 0 };
  store.recordUsage({ source: "decree", commandId: id, ...usage, costUsd: 0.25 });
  store.recordUsage({ source: "ai", commandId: id, ...usage, costUsd: 0.05 });
  store.insertTask({ id: "tabcd", description: "heckle everyone", code: "", commandId: id });
  store.recordUsage({ source: "ai", taskId: "tabcd", ...usage, costUsd: 0.1 });
  const report = (await run("cost"))!;
  expect(report).toContain("All time: **$0.40** (3 calls");
  expect(report).toContain("#1 $0.30");
  expect(report).toContain("`tabcd` $0.10 over 1 calls");
  expect(await run("history")).toContain("· $0.30");
});

test("orders lists saved orders and who made them", async () => {
  const { store, run } = setup();
  expect(await run("orders")).toContain("`summary`");
  store.saveOrder({ name: "rollcall", description: "Ping everyone online", code: "" });
  store.saveOrder({ name: "joke", description: "Tell a joke", code: "", ownerId: "c1" });
  store.markOrderUsed("rollcall");
  store.markOrderUsed("rollcall");
  store.markOrderUsed("joke");
  const list = (await run("orders"))!;
  expect(list).toContain("`rollcall` Ping everyone online · cast 2×, last <t:");
  expect(list).toContain("`joke` Tell a joke · by <@c1> · cast 1×");
  expect(list).toContain("`summary`");
  expect(list).toContain("never cast");
  expect(list.indexOf("rollcall")).toBeLessThan(list.indexOf("joke")); // most cast first
  expect(list.indexOf("joke")).toBeLessThan(list.indexOf("`summary`"));
});

test("an order can be forgotten in several phrasings; a courtier only their own", async () => {
  const { store, run } = setup();
  const save = (name: string, ownerId: string | null = null) => store.saveOrder({ name, description: "d", code: "", ownerId });
  save("joke", "c1");
  save("rollcall");
  save("dance", "z9");
  expect(await run("forget order rollcall", COURTIER)).toBe(
    "Order `rollcall` belongs to the monarch; a courtier may only change or delete their own orders.",
  );
  expect(await run("remove the dance order", COURTIER)).toBe(
    "Order `dance` belongs to another courtier; a courtier may only change or delete their own orders.",
  );
  expect(await run("remove the joke order.", COURTIER)).toBe("Order `joke` forgotten.");
  expect(await run("delete the order called rollcall")).toBe("Order `rollcall` forgotten.");
  expect(await run("Forget `dance` order")).toBe("Order `dance` forgotten.");
  expect(await run("delete order rollcall")).toBe("No order called `rollcall`.");
  expect(store.orders().map((o) => o.name)).toEqual(["summary"]);
  for (const decree of ["delete this order", "remove the order", "forget my old order", "remove the spam from #orders"]) {
    expect(await run(decree)).toBeUndefined();
  }
});

test("the monarch blocks and unblocks channels; everyone may list them; decrees starting with 'block' still reach Claude", async () => {
  const { store, env, run } = setup();
  expect(store.blockedChannels().map((r) => r.channel_id)).toEqual(["200000000000000001", "200000000000000002"]); // the defaults
  expect(await run("blocked", COURTIER)).toContain("<#200000000000000001>");

  expect(await run("block #staff", COURTIER)).toBe("Only the monarch may do that.");
  expect(await run("unblock #staff", COURTIER)).toBe("Only the monarch may do that.");
  expect(await run("block #staff")).toStartWith("Blocked <#100000000000000002> (#staff).");
  expect(await run("block <#100000000000000002>")).toBe("<#100000000000000002> (#staff) is already blocked.");
  expect(await run("block channel general")).toStartWith("Blocked <#100000000000000001> (#general).");
  expect(await run("block #nowhere")).toBe("I can't find a channel called #nowhere.");
  expect(await run("blocked channels")).toContain("<#100000000000000001> (#general)");

  expect(await run("unblock 200000000000000001")).toBe("Unblocked <#200000000000000001>.");
  expect(await run("unblock 200000000000000001")).toBe("<#200000000000000001> wasn't blocked.");
  expect(store.blockedChannelIds()).toEqual(new Set(["200000000000000002", "100000000000000002", "100000000000000001"]));

  for (const decree of ["block Z from posting in general", "block everyone from #memes for an hour"]) {
    expect(await handleBuiltin(decree, env)).toBeNull();
  }
});

test("the registry drives the help text and the names orders may not take", async () => {
  const { run } = setup();
  const help = await run("help");
  for (const b of BUILTINS) {
    expect(b.words.length).toBeGreaterThan(0);
    expect(help).toContain(`\`${b.usage}\` — ${b.about}${b.monarchOnly ? " 👑" : ""}`);
    for (const word of b.words) expect(invalidOrderName(word)).toContain("built-in");
  }
});

test("tasks, stop all and history cover only the server the command acts on", async () => {
  const { store, tasks, env } = setup();
  const run = async (command: string) => (await handleBuiltin(command, { ...env, guildId: "g1" }))?.text;
  const here = await tasks.create({ description: "here", code: `task.on("x", () => {})`, commandId: null, ctx: {}, guildId: "g1" });
  const there = await tasks.create({ description: "there", code: `task.on("x", () => {})`, commandId: null, ctx: {}, guildId: "g2" });
  expect(await run("tasks")).toContain(here.id);
  expect(await run("tasks")).not.toContain(there.id);
  expect(await run("stop all")).toBe("Cancelled 1 task(s) in this server.");
  expect(tasks.has(there.id)).toBe(true);

  store.insertCommand({ channelId: "c1", text: "decree in g1", guildId: "g1" });
  store.insertCommand({ channelId: "c2", text: "decree in g2", guildId: "g2" });
  expect(await run("history")).toContain("decree in g1");
  expect(await run("history")).not.toContain("decree in g2");
});
