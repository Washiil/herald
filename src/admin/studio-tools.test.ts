import { afterAll, expect, test } from "bun:test";
import { ChannelType, Collection } from "discord.js";
import type { StudioTurnEvent } from "./api.ts";
import { COURTIER, type FakeReply, fakeClaude, startFixture, text, toolUse } from "./test-fixture.ts";

/** What the fake Claude says next: tests set it before each turn (`n` counts its requests in the turn). */
let script: (body: any, n: number) => FakeReply = () => ({ content: [text("")] });
let first = 0;
const { claude, bodies } = fakeClaude((body, n) => script(body, n - first));
const fixture = await startFixture({ claude });
const { store, client, herald, admin, cookie } = fixture;
afterAll(() => fixture.stop());

// The home server, with channels (one blocked), roles and members to look up.
const guild = client.guilds.cache.get("g1");
const channel = (id: string, name: string, type: ChannelType, position: number, parent: string | null = null) => ({
  id,
  name,
  type,
  position,
  parent: parent ? { name: parent } : null,
});
guild.channels.cache = new Collection([
  ["500000000000000001", channel("500000000000000001", "Kingdom", ChannelType.GuildCategory, 0)],
  ["500000000000000002", channel("500000000000000002", "bells", ChannelType.GuildText, 1, "Kingdom")],
  ["500000000000000003", channel("500000000000000003", "staff", ChannelType.GuildText, 2, "Kingdom")],
]);
store.blockChannel("500000000000000003", "staff");
guild.roles = {
  cache: new Collection([
    ["600000000000000001", { id: "600000000000000001", name: "Peasant", hexColor: "#808080", position: 1, members: { size: 12 } }],
    ["600000000000000002", { id: "600000000000000002", name: "Monarch", hexColor: "#000000", position: 5, members: { size: 1 } }],
  ]),
};
const member = (id: string, username: string, nickname: string | null) => ({
  id,
  nickname,
  displayName: nickname ?? username,
  user: { username, globalName: null, bot: false },
});
guild.members.cache = new Collection([
  ["700000000000000001", member("700000000000000001", "colden", "Colden the Bold")],
  ["700000000000000002", member("700000000000000002", "una", null)],
]);
store.kvSet("bell_count", { colden: 3, una: 1 });
store.kvSet("quotes", ["a", "b", "c"]);
store.db.exec("CREATE TABLE x_rings (user_id TEXT, at INTEGER)");
// Running tasks: a courtier's pet in the home server, and one in another server, which isn't listed.
const runTask = async (code: string, guildId: string, ownerId?: string) =>
  (await herald.tasks.create({ description: `pet in ${guildId}`, code, commandId: null, ctx: {} as any, guildId, ownerId })).id;
const pet = await runTask(
  `task.state.hunger = 3; task.expose("hunger"); task.on("task:pet.fed", () => {}); task.on("messageCreate", () => {}); task.emit("pet.born"); task.command("pet", () => {});`,
  "g1",
  COURTIER,
);
await runTask(`task.on("task:pet.fed", () => {});`, "g2");
// Statuses on members of the home server, and one in another server, which isn't listed.
herald.statuses.set("g1", "700000000000000001", "infected", null, "m");
herald.statuses.set("g1", "700000000000000002", "infected", null, "m");
herald.statuses.set("g1", "700000000000000002", "cursed", 60_000, "m");
herald.statuses.set("g2", "700000000000000002", "elsewhere", null, "m");

const CODE = "task.on('messageCreate', () => {});";

/** One turn: the events it streamed (all of them, or until `hangUpAfter` text pieces, then it hangs up). */
async function turn(id: number, hangUpAfter?: number | "lookup"): Promise<StudioTurnEvent[]> {
  first = bodies.length;
  const hangUp = new AbortController();
  const res = await fetch(`${admin.url}/api/studio/sessions/${id}/turn`, {
    method: "POST",
    headers: { cookie, "content-type": "application/json" },
    body: JSON.stringify({ instruction: "ring in #bells for colden", code: CODE }),
    signal: hangUp.signal,
  });
  const events: StudioTurnEvent[] = [];
  const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader();
  let pending = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      const lines = (pending + value).split("\n");
      pending = lines.pop()!;
      for (const line of lines) if (line) events.push(JSON.parse(line));
      const enough =
        hangUpAfter === "lookup"
          ? events.some((e) => e.type === "lookup")
          : hangUpAfter !== undefined && events.filter((e) => e.type === "text").length >= hangUpAfter;
      if (enough) {
        hangUp.abort();
        break;
      }
    }
  } catch {
    // hung up
  }
  return events;
}

/**
 * The tool results a request carries, parsed, by the name of the tool each answers (`calls`: tool_use id to name, as the
 * script asked; the runner continues a thread, so the next request carries only the results, not the calls).
 */
function results(body: any, calls: Record<string, string>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const m of body.messages) {
    if (!Array.isArray(m.content)) continue;
    for (const block of m.content) {
      if (block.type !== "tool_result") continue;
      const content = typeof block.content === "string" ? block.content : block.content.map((c: any) => c.text).join("");
      out[calls[block.tool_use_id]!] = JSON.parse(content);
    }
  }
  return out;
}

const usageRows = () => (store.db.query("SELECT COUNT(*) AS n FROM usage WHERE source = 'admin'").get() as { n: number }).n;

test("Claude looks up channels, roles, members, kv keys, tables, tasks and statuses before it writes, and the reply says what it looked up", async () => {
  const session = store.createStudioSession({ taskId: null, title: "Bells", guildId: "g1", draft: CODE, base: null });
  script = (_body, n) =>
    n === 0
      ? {
          content: [
            text("Let me check the server."),
            toolUse("c1", "list_channels", {}),
            toolUse("c2", "list_roles", {}),
            toolUse("c3", "find_members", { name: "colden" }),
            toolUse("c4", "list_kv_keys", {}),
            toolUse("c5", "list_tables", {}),
            toolUse("c6", "list_tasks", {}),
            toolUse("c7", "list_statuses", {}),
          ],
          stop_reason: "tool_use",
        }
      : { content: [text("It rings in #bells for Colden.\n\n```js\ntask.on('messageCreate', () => {});\n```")] };
  const before = usageRows();
  const events = await turn(session.id);

  const found = results(bodies.at(-1), {
    c1: "list_channels",
    c2: "list_roles",
    c3: "find_members",
    c4: "list_kv_keys",
    c5: "list_tables",
    c6: "list_tasks",
    c7: "list_statuses",
  });
  expect(found.list_channels).toEqual([
    { id: "500000000000000001", name: "Kingdom", kind: "category", category: null },
    { id: "500000000000000002", name: "bells", kind: "text", category: "Kingdom" },
    { id: "500000000000000003", name: "staff", kind: "text", category: "Kingdom", blocked: true },
  ]);
  expect(found.list_roles).toEqual([
    { id: "600000000000000002", name: "Monarch", colour: "#000000", position: 5, members: 1 },
    { id: "600000000000000001", name: "Peasant", colour: "#808080", position: 1, members: 12 },
  ]);
  expect(found.find_members).toEqual([
    { id: "700000000000000001", username: "colden", displayName: "Colden the Bold", nickname: "Colden the Bold", bot: false },
  ]);
  expect(found.list_kv_keys).toEqual([
    { key: "bell_count", kind: "object", size: 2 },
    { key: "quotes", kind: "list", size: 3 },
  ]);
  expect(found.list_tables).toEqual([{ table: "x_rings", columns: ["user_id TEXT", "at INTEGER"] }]);
  expect(found.list_tasks).toEqual([
    {
      id: pet,
      description: "pet in g1",
      owner: `courtier Colden (${COURTIER})`,
      commands: ["pet"],
      hears: ["task:pet.fed"],
      emits: ["task:pet.born"],
      exposes: ["hunger"],
      hearsHerald: false,
    },
  ]);
  expect(found.list_statuses).toEqual([
    { name: "infected", members: 2, who: ["700000000000000001", "700000000000000002"] },
    { name: "cursed", members: 1, who: ["700000000000000002"] },
  ]);

  // Every round streamed, apart; every call metered; the reply keeps what it looked up.
  const said = events.flatMap((e) => (e.type === "text" ? [e.text] : [])).join("");
  expect(said).toStartWith("Let me check the server.\n\nIt rings in #bells for Colden.");
  expect(events.filter((e) => e.type === "lookup").map((e) => (e as { label: string }).label)).toEqual([
    "channels",
    "roles",
    "members 'colden'",
    "kv keys",
    "tables",
    "tasks",
    "statuses",
  ]);
  expect(usageRows()).toBe(before + 2);
  const reply = events.at(-1) as Extract<StudioTurnEvent, { type: "reply" }>;
  expect(reply.message).toMatchObject({
    status: "done",
    code: CODE,
    lookups: ["channels", "roles", "members 'colden'", "kv keys", "tables", "tasks", "statuses"],
  });
  expect(reply.message.text).toStartWith("Let me check the server.");
  expect(store.studioMessages(session.id).at(-1)!.lookups).toBe(JSON.stringify(reply.message.lookups));
  // The tools come first, as they are every turn: with the instructions, a prefix the cache keeps. (The next round
  // continues the turn's thread, so it sends only what's new.)
  const opening = bodies.at(-2);
  expect(opening.tools.map((t: { name: string }) => t.name)).toEqual([
    "list_channels",
    "list_roles",
    "find_members",
    "list_kv_keys",
    "list_tables",
    "list_tasks",
    "list_statuses",
  ]);
  expect(opening.system[0].cache_control).toEqual({ type: "ephemeral" });
  expect(opening.cache_control).toEqual({ type: "ephemeral" }); // this round's exchange, cached for the next
});

test("lookups are bounded however big the server is", async () => {
  const many = new Collection(
    Array.from({ length: 250 }, (_, i) => {
      const id = String(510000000000000000n + BigInt(i));
      return [id, channel(id, `c${i}`, ChannelType.GuildText, i)] as const;
    }),
  );
  const saved = guild.channels.cache;
  guild.channels.cache = many;
  try {
    const session = store.createStudioSession({ taskId: null, title: "Big", guildId: "g1", draft: CODE, base: null });
    script = (_body, n) =>
      n === 0 ? { content: [toolUse("c1", "list_channels", {})], stop_reason: "tool_use" } : { content: [text("ok")] };
    await turn(session.id);
    expect((results(bodies.at(-1), { c1: "list_channels" }).list_channels as unknown[]).length).toBe(200);
  } finally {
    guild.channels.cache = saved;
  }
});

test("stopping after a lookup keeps the reply as far as it got, with its lookups, and meters both rounds", async () => {
  const session = store.createStudioSession({ taskId: null, title: "Stopped", guildId: "g1", draft: CODE, base: null });
  script = (_body, n) =>
    n === 0
      ? { content: [toolUse("c1", "list_roles", {})], stop_reason: "tool_use" }
      : { content: [text(`Writing it now, slowly.\n\n\`\`\`js\n${"// more\n".repeat(30)}\`\`\``)], pace: 15 };
  const before = usageRows();
  const events = await turn(session.id, 2);
  expect(events.some((e) => e.type === "lookup")).toBe(true);
  for (let i = 0; i < 200 && store.studioMessages(session.id).length < 2; i++) await Bun.sleep(10);
  const stopped = store.studioMessages(session.id)[1]!;
  expect(stopped).toMatchObject({ status: "stopped", code: null, lookups: JSON.stringify(["roles"]) });
  expect(usageRows()).toBe(before + 2); // the lookup round, and the stopped one as far as it got
});

test("stopping while a lookup runs asks Claude nothing more, and meters only the round that asked for it", async () => {
  const session = store.createStudioSession({ taskId: null, title: "Slow", guildId: "g1", draft: CODE, base: null });
  const fetchAll = guild.members.fetch;
  guild.members.fetch = async () => {
    await Bun.sleep(300); // a slow full fetch of the members
    throw new Error("rate limited");
  };
  try {
    script = (_body, n) =>
      n === 0
        ? { content: [toolUse("c1", "find_members", { name: "una" })], stop_reason: "tool_use" }
        : { content: [text("Never asked for.")] };
    const before = usageRows();
    const events = await turn(session.id, "lookup");
    expect(events.at(-1)).toEqual({ type: "lookup", label: "members 'una'" });
    for (let i = 0; i < 200 && store.studioMessages(session.id).length < 2; i++) await Bun.sleep(10);
    await Bun.sleep(400); // the lookup finishes meanwhile
    expect(bodies.length - first).toBe(1);
    expect(usageRows()).toBe(before + 1);
    expect(store.studioMessages(session.id)[1]).toMatchObject({ status: "stopped", lookups: JSON.stringify(["members 'una'"]) });
  } finally {
    guild.members.fetch = fetchAll;
  }
});

test("a reply still looking things up when its rounds run out says so", async () => {
  const session = store.createStudioSession({ taskId: null, title: "Curious", guildId: "g1", draft: CODE, base: null });
  script = (_body, n) => ({ content: [text(n === 0 ? "Checking." : ""), toolUse(`c${n}`, "list_roles", {})], stop_reason: "tool_use" });
  const events = await turn(session.id);
  expect(bodies.length - first).toBe(6);
  const reply = events.at(-1) as Extract<StudioTurnEvent, { type: "reply" }>;
  expect(reply.message.text).toBe("Checking.\n\n(It looked things up for too long: ask again.)");
  expect(reply.message.lookups).toHaveLength(6);
});
