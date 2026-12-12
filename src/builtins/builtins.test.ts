import { expect, test } from "bun:test";
import { EventEmitter } from "node:events";
import { dismissCourtier, type Requester } from "../court/index.ts";
import { openDb, Store } from "../db/index.ts";
import { saveNote } from "../runtime/memory.ts";
import { Statuses } from "../runtime/statuses.ts";
import { TaskManager } from "../runtime/tasks/index.ts";
import { BUILTINS, type BuiltinEnv, builtinTaking, handleBuiltin } from "./index.ts";

const MONARCH: Requester = { id: "m", role: "monarch", name: "Queen" };
const COURTIER: Requester = { id: "c1", role: "courtier", name: "Colden" };

const CHANNELS: Record<string, string> = { "100000000000000001": "general", "100000000000000002": "staff" };

function member(id: string, username: string, displayName = username, bot = false) {
  return { id, displayName, nickname: null, user: { username, globalName: null, bot } } as any;
}

/** Two members whose names `ze` matches, for lookups by name. */
const ZEDS = [member("123456789012345678", "zed", "Zed"), member("123456789012345679", "zedediah", "Zedediah")];

function setup(requester: Requester = MONARCH, members: any[] = []) {
  const store = new Store(openDb(":memory:", { blockedChannels: ["200000000000000001", "200000000000000002"] }));
  const client = new EventEmitter();
  const tasks = new TaskManager({ client, store, botId: () => "bot", taskCtx: async (_row, from) => from ?? {} });
  const statuses = new Statuses({ store, announce: () => {} });
  const env: BuiltinEnv = {
    store,
    tasks,
    statuses,
    requester,
    monarchId: MONARCH.id,
    findMember: async (q) => members.filter((m) => m.id === q || m.user.username.toLowerCase().includes(q.toLowerCase())),
    findChannel: (q) => {
      const id = q.match(/^<#(\d+)>$/)?.[1] ?? (/^\d{15,}$/.test(q) ? q : null);
      if (id) return { id, name: CHANNELS[id] ?? null };
      const found = Object.entries(CHANNELS).find(([, name]) => name === q.replace(/^#/, ""));
      return found ? { id: found[0], name: found[1] } : `I can't find a channel called ${q}.`;
    },
  };
  const run = async (command: string, as?: Requester) => (await handleBuiltin(command, as ? { ...env, requester: as } : env))?.text;
  return { store, tasks, statuses, env, run, client };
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
  expect(await run("help")).toContain(
    "`code <task id>` — show the code a task runs\n`code [decree #]` — show the code a decree ran (default: the last one) 👑",
  );
  expect(await run("help")).toContain("In a DM, send `SERVER_ID <decree>` or type the decree and pick a server");
  expect(await run("help")).toContain("Courtiers may give only mild decrees");
  expect(await run("help")).toContain("and whatever powers the monarch grants them besides (`court` lists them)");
});

test("tasks and stop", async () => {
  const { tasks, run } = setup();
  expect(await run("tasks")).toContain("No tasks");
  const { id } = await tasks.create({ description: "bell", code: `task.on("messageCreate", () => {})`, commandId: null, ctx: {} });
  expect(await run("TASKS")).toContain(id);
  expect(await run(`stop ${id}`)).toContain("cancelled");
  // As `tasks` prints an id (in backticks), or quoted: still the built-in, never a decree.
  for (const pasted of ["`ID`", '"ID"', "#ID"]) {
    const { id: again } = await tasks.create({ description: "bell", code: `task.on("x", () => {})`, commandId: null, ctx: {} });
    expect(await run(`stop ${pasted.replace("ID", again)}`)).toBe(`Task \`${again}\` cancelled.`);
  }
  await tasks.create({ description: "a", code: `task.on("x", () => {})`, commandId: null, ctx: {} });
  expect(await run("stop all")).toBe("Cancelled 1 task(s) in this server.");
});

test("tasks names the commands each task answers", async () => {
  const { tasks, run } = setup();
  const code = `task.command("quote", () => {}); task.command("quote add", () => {});`;
  const { id } = await tasks.create({ description: "quotes", code, commandId: null, ctx: {} });
  expect(await run("tasks")).toContain(`\`${id}\` quotes · answers \`quote\`, \`quote add\` · made <t:`);
});

/** Commands with a long run of spaces where `add <name> to the court` and `remove <name> from the court` take a name. */
const SPACED = [`add${" ".repeat(4000)}to`, `remove${" ".repeat(4000)}from`, `add a${" \t\n".repeat(1300)}to`];

test("a built-in reads a command on one line, so a long run of spaces can't make its pattern backtrack, and it matches as before", async () => {
  const { env } = setup();
  const started = performance.now();
  for (const text of SPACED) expect(await handleBuiltin(text, env)).toBeNull();
  expect(performance.now() - started).toBeLessThan(250); // seconds each, when those patterns read the spaces as typed
  expect(await handleBuiltin("add  Colden the\n Bold   to the   court", env)).toEqual({
    text: `I can't find anyone called "Colden the Bold".`,
  });
});

test("which built-in takes a command is read as handleBuiltin reads it, on one line, as quickly", () => {
  const started = performance.now();
  for (const text of SPACED) expect(builtinTaking(text)).toBeUndefined();
  expect(performance.now() - started).toBeLessThan(250);
  expect(builtinTaking("add  Colden the\n Bold   to the   court")?.usage).toBe("add <name> to the court");
  expect(builtinTaking(" STOP ")?.usage).toBe("stop <task id>"); // a first word alone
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
  for (const cmd of ["stop all", "history", "cost", "code 1", "code #1", "add z to the court", "remove z from the court", "block"]) {
    expect(await run(cmd, COURTIER)).toBe("Only the monarch may do that.");
  }
  // A command's first word alone says how to type the forms they may use, rather than going to Claude.
  expect(await run("code", COURTIER)).toBe("Usage: `code <task id>`");
  expect(await run("stop", COURTIER)).toBe("Usage: `stop <task id>`");
  expect(await run("STOP")).toBe("Usage: `stop <task id>` or `stop all`");
  expect(await run("forget", COURTIER)).toBe("Usage: `forget <note id>`");
  expect(await run("block")).toBe("Usage: `block #channel`");
  // A word that's neither a decree's number nor any task's id is a decree, for a courtier as for the monarch.
  for (const decree of ["code snake", "code tetris-clone", "code `pong`", "code toast", "stop tests"]) {
    expect(await run(decree, COURTIER)).toBeUndefined();
    expect(await run(decree)).toBeUndefined();
  }
  // Any task's code, though, the monarch's and ended ones too; a decree's stays the monarch's.
  expect(await run(`code ${theirs.id}`, COURTIER)).toContain(`Task \`${theirs.id}\` (active): theirs`);
  tasks.cancel(theirs.id);
  expect(await run(`code \`${theirs.id}\``, COURTIER)).toContain('task.on("x", () => {})');
  expect(await run(`stop ${theirs.id}`, COURTIER)).toBe(`No active task with id ${theirs.id}.`); // ended, but a task's id
  expect(await run("court", COURTIER)).toBe("The court is empty.");
});

test("court lists each courtier with the powers the monarch granted them, by label in the registry's order, for anyone to read", async () => {
  const { store, run } = setup();
  store.addCourtier("c1", "Colden");
  store.addCourtier("c2", "Viv");
  store.setCourtierPowers("c1", ["roles", "summon-dragons", "kick"]);
  const court = "**The court**\n<@c1> (Colden): Kick members, Manage roles\n<@c2> (Viv)";
  expect([await run("court"), await run("the court", COURTIER)]).toEqual([court, court]);
});

test("adding and removing courtiers by name, with ambiguity and their tasks cleaned up", async () => {
  const [zed, zedediah, botty, uma] = ["300000000000000001", "300000000000000002", "300000000000000003", "300000000000000004"];
  const members = [
    member(zed, "zed", "Zed"),
    member(zedediah, "zedediah", "Zedediah"),
    member(botty, "botty", "Botty", true),
    member(uma, "uma"),
  ];
  const { store, tasks, run } = setup(MONARCH, members);
  expect(await run("add nobody to the court")).toContain("can't find anyone");
  expect(await run("add botty to the court")).toBe("Bots cannot join the court.");
  expect(await run("add zed to the court")).toBe(`Zed (<@${zed}>) is now in the court.`); // exact username wins over "zedediah"
  expect(await run("add ze to the court")).toContain('"ze" could be Zed (@zed), Zedediah (@zedediah)');
  expect(await run("add @uma into court")).toContain("is now in the court");
  expect(await run("add uma to the court")).toBe(`uma (<@${uma}>) is already in the court.`);
  expect(store.isCourtier(zed)).toBe(true);
  expect(await run("court")).toContain(`<@${zed}> (Zed)`);

  await tasks.create({ description: "zed's", code: `task.on("x", () => {})`, commandId: null, ctx: {}, ownerId: zed });
  expect(await run("remove Zed from the court")).toBe(`Zed (<@${zed}>) is no longer in the court. Cancelled 1 of their task(s).`);
  expect(store.isCourtier(zed)).toBe(false);
  expect(await run("remove zed from the court")).toBe(`Zed (<@${zed}>) isn't in the court.`);

  // One who has left the server is found by mention or id, under the name the court knows them by.
  const gone = "300000000000000009";
  store.addCourtier(gone, "Ghost");
  expect(await run(`remove <@${gone}> from the court`)).toBe(`Ghost (<@${gone}>) is no longer in the court.`);
  store.addCourtier(gone, "Ghost");
  expect(await run(`remove ${gone} from the court`)).toBe(`Ghost (<@${gone}>) is no longer in the court.`);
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
  expect(await run("code nothing-here")).toBeUndefined(); // not a decree's number: a decree
  expect(await run("code a game that uses reactions")).toBeUndefined(); // more than one word goes to Claude
  const history = (await run("history"))!;
  expect(history).toContain("kick Z");
  expect(history).toContain("hello (by <@c1>)");
});

test("code shows a task's current code, and the code an old order cast ran, kept on its decree's row", async () => {
  const { store, run } = setup();
  store.insertTask({ id: "tabcd", description: "heckle everyone", code: "task.on('messageCreate', heckle)", commandId: null });
  expect(await run("code tabcd")).toContain("task.on('messageCreate', heckle)");
  expect(await run("code joke")).toBeUndefined();
  const old = store.insertCommand({ channelId: "c", text: "joke", userId: "m" });
  store.appendCommandCode(old, { tool: "order", description: "joke", code: "await ctx.channel.send('knock knock')" });
  expect(await run(`code ${old}`)).toContain("// 1. order: joke\nawait ctx.channel.send('knock knock')");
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

test("the registry drives the help text", async () => {
  const { run } = setup();
  const help = await run("help");
  for (const b of BUILTINS) expect(help).toContain(`\`${b.usage}\` — ${b.about}${b.monarchOnly ? " 👑" : ""}`);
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
  // A decree's code too, asked for by number: another server's isn't found from here.
  const there2 = store.insertCommand({ channelId: "c2", text: "code in g2", guildId: "g2" });
  store.appendCommandCode(there2, { tool: "run_code", description: "x", code: "return 1" });
  expect(await run(`code ${there2}`)).toBe("No such decree.");
});

test("status shows your statuses in this server, or someone's; only a bare status, or one naming someone, is it", async () => {
  const { env, statuses } = setup(COURTIER, ZEDS);
  const here = { ...env, guildId: "g1" };
  const say = async (command: string, where: BuiltinEnv = here) => (await handleBuiltin(command, where))?.text;
  expect(await say("status")).toBe("You have no statuses here.");

  statuses.set("g1", "c1", "cursed", null, "m");
  statuses.set("g1", "c1", "infected", 60_000, "m");
  statuses.set("g2", "c1", "elsewhere", null, "m");
  // The oldest first (in the same moment, by name), each with when it began and when it ends.
  expect(await say("STATUS")).toMatch(
    /^\*\*Your statuses here\*\*\n`cursed` · since <t:\d+:R> · until cleared\n`infected` · since <t:\d+:R> · ends <t:\d+:R>$/,
  );

  const zed = "123456789012345678";
  statuses.set("g1", zed, "jester", null, "c1");
  for (const asked of [`status <@${zed}>`, `status <@!${zed}>`, `status ${zed}`]) expect(await say(asked)).toContain("`jester`");
  expect(await say(`status ${zed}`)).toStartWith(`**Statuses of <@${zed}> here**\n`);
  expect(await say("status <@223456789012345678>")).toBe("<@223456789012345678> has no statuses here.");
  // By name, as `add … to the court` finds them: an exact username wins, and an @name that's nobody's is said so.
  for (const asked of ["status zed", "status @Zed"]) expect(await say(asked)).toStartWith(`**Statuses of <@${zed}> here**\n`);
  expect(await say("status @ze")).toStartWith('"ze" could be Zed (@zed), Zedediah (@zedediah)');
  // A bare word must be exactly someone's name: "ze" only starts two, so it's a decree, as "status a" is.
  for (const decree of ["status ze", "status a", "status zedd"]) expect(await handleBuiltin(decree, here)).toBeNull();
  expect(await say("status ZEDEDIAH")).toBe("<@123456789012345679> has no statuses here.");
  expect(await say("status @nobody")).toBe('I can\'t find anyone called "nobody".');
  expect(await say("status", env)).toBe("Statuses belong to a server, and there's none to look in.");
  // A stored end that isn't a date (from before ends were kept to real dates) is said so, not printed as nonsense.
  env.store.putStatus({ guildId: "g1", userId: zed, name: "odd", at: Date.now(), expiresAt: 1e300, byUser: "m", byTask: null });
  expect(await say(`status ${zed}`)).toContain("`odd` · since <t:");
  expect(await say(`status ${zed}`)).toContain("ends at a time that can't be read");
  // Anything more is a decree.
  for (const decree of ["status report on the server please", "status of the bells", "statuses", "status report", `status ${zed} please`]) {
    expect(await handleBuiltin(decree, here)).toBeNull();
  }
});

test("memory shows what Herald remembers about you or anyone; forget drops any note but one about the monarch, hers alone; anything more is a decree", async () => {
  const queen: Requester = { id: "100000000000000001", role: "monarch", name: "Queen" };
  const { env: base, store } = setup(COURTIER, ZEDS);
  const env = { ...base, monarchId: queen.id };
  const say = async (command: string, as?: Requester) => (await handleBuiltin(command, as ? { ...env, requester: as } : env))?.text;
  const note = (about: string, text: string, by = about) => saveNote(store, { about, text, by, commandId: null }).note.id;
  expect(await say("memory")).toBe("I don't remember anything about you.");
  const zed = "123456789012345678";
  const tea = note("c1", "Likes tea.");
  const jester = note("c1", "Is the court's jester.", queen.id);
  const zeds = note(zed, "Likes coffee.");
  const queens = note(queen.id, "Rules.");
  // The most recent first, each with its id and age, and who said it when it wasn't them.
  expect(await say("MEMORY")).toMatch(
    new RegExp(
      `^\\*\\*What I remember about you\\*\\*\\n\`#2\` Is the court's jester\\. · <t:\\d+:R> · from <@${queen.id}>\\n\`#1\` Likes tea\\. · <t:\\d+:R>\\nDrop one with \`forget <note id>\`\\.$`,
    ),
  );

  // Anyone's, for the court; how to drop one only where the requester may.
  for (const asked of [`memory <@${zed}>`, `memory <@!${zed}>`, `memory ${zed}`]) {
    for (const as of [COURTIER, queen]) {
      const shown = (await say(asked, as))!;
      expect(shown).toStartWith(`**What I remember about <@${zed}>**\n\`#3\` Likes coffee. · <t:`);
      expect(shown).toEndWith("Drop one with `forget <note id>`.");
    }
  }
  expect(await say(`memory ${queen.id}`)).toMatch(/^\*\*What I remember about <@100000000000000001>\*\*\n`#4` Rules\. · <t:\d+:R>$/);
  expect(await say(`memory ${queen.id}`, queen)).toEndWith("Drop one with `forget <note id>`.");
  expect(await say("memory 223456789012345678", queen)).toBe("I don't remember anything about <@223456789012345678>.");
  expect(await say("memory zed")).toStartWith(`**What I remember about <@${zed}>**`); // by name, as for status
  expect(await say("memory @ze")).toStartWith('"ze" could be');
  expect(await handleBuiltin("memory ze", env)).toBeNull(); // only a part of their names

  // A courtier forgets any note but one about the monarch (whoever saved it); the monarch anyone's.
  expect(await say(`forget #${queens}`)).toBe("Note #4 wasn't forgotten: only the monarch may save or forget a note about the monarch.");
  expect(store.getNote(queens)).not.toBeNull();
  expect(await say(`forget ${zeds}`)).toBe("Forgot note #3.");
  expect(await say(`forget ${jester}`)).toBe("Forgot note #2.");
  expect(await say(`FORGET note #${tea}`)).toBe("Forgot note #1.");
  expect(await say("forget 1")).toBe("No note #1.");
  expect(await say(`forget ${queens}`, queen)).toBe("Forgot note #4.");

  for (const decree of [
    "forget that",
    "forget what I said about tea",
    "forget everything about me",
    "forget 12 and 13",
    "memory game please",
    "memories",
    "memory nobody",
    `memory ${zed} please`,
    "remember that I like tea",
  ]) {
    expect(await handleBuiltin(decree, env)).toBeNull();
  }
});

test("dismissing a courtier keeps what Herald remembers about them, for the monarch to delete or for when they're back", async () => {
  const { env, store } = setup();
  store.addCourtier("c1", "Colden");
  saveNote(store, { about: "c1", text: "Likes tea.", by: "c1", commandId: null });
  expect(dismissCourtier(env, "c1")).toBe(0);
  expect(store.notesOf("c1").map((n) => n.text)).toEqual(["Likes tea."]);
});
