import { expect, test } from "bun:test";
import { EventEmitter } from "node:events";
import { Collection } from "discord.js";
import { acting } from "../court/index.ts";
import { type OutboundDmRow, openDb, Store } from "../db/index.ts";
import { inChain, START } from "../runtime/tasks/chain.ts";
import { bus } from "../util/events.ts";
import { workScope } from "../util/log.ts";
import { recordOutboundDm } from "./dm-log.ts";
import { Herald } from "./herald.ts";

/** The last `limit` DMs Herald logged to `userId`, newest first (the panel reads them with its own SQL). */
function dmsTo(store: Store, userId: string, limit: number): OutboundDmRow[] {
  return store.db.query("SELECT * FROM outbound_dms WHERE user_id = ? ORDER BY id DESC LIMIT ?").all(userId, limit) as OutboundDmRow[];
}

const BOT = "999";

/** A Herald whose client fetches DM channel `c1` as one with user `u1`. */
function setup() {
  const store = new Store(openDb(":memory:"));
  const fetched: string[] = [];
  const client = Object.assign(new EventEmitter(), {
    user: { id: BOT },
    guilds: { cache: new Collection() },
    users: { cache: new Collection([["u1", { displayName: "Una" }]]) },
    channels: {
      cache: new Collection(),
      fetch: async (id: string) => {
        fetched.push(id);
        return { recipientId: "u1" };
      },
    },
  }) as any;
  return { store, fetched, herald: new Herald({ client, store, monarchId: "m", agent: {} as any }) };
}

function sent(
  herald: Herald,
  opts: { author?: string; dm?: boolean; recipientId?: string; content?: string; embeds?: object[]; files?: number } = {},
) {
  return {
    author: { id: opts.author ?? BOT },
    client: herald.client,
    channelId: "c1",
    createdTimestamp: 1000,
    content: opts.content ?? "done",
    embeds: opts.embeds ?? [],
    attachments: { size: opts.files ?? 0 },
    inGuild: () => opts.dm === false,
    channel: { isDMBased: () => opts.dm !== false, recipientId: opts.recipientId ?? "u1" },
  } as any;
}

test("a DM Herald sends is logged against its recipient and announced", async () => {
  const { store, herald } = setup();
  const seen: unknown[] = [];
  const off = bus.on("dm", (e) => void seen.push(e));
  await recordOutboundDm(herald, sent(herald, { files: 2 }));
  off();
  expect(dmsTo(store, "u1", 10)).toEqual([{ id: 1, at: 1000, user_id: "u1", channel_id: "c1", text: "done", files: 2 }]);
  expect(seen).toEqual([{ id: 1, at: 1000, userId: "u1", userName: "Una", channelId: "c1", text: "done", files: 2 }]);
});

test("others' messages and Herald's messages in servers aren't logged", async () => {
  const { store, herald } = setup();
  await recordOutboundDm(herald, sent(herald, { author: "u1" }));
  await recordOutboundDm(herald, sent(herald, { dm: false }));
  expect(dmsTo(store, "u1", 10)).toEqual([]);
});

test("a DM channel that only knows Herald as its recipient is fetched to find the other one", async () => {
  const { store, fetched, herald } = setup();
  await recordOutboundDm(herald, sent(herald, { recipientId: BOT }));
  expect(fetched).toEqual(["c1"]);
  expect(dmsTo(store, "u1", 10)).toHaveLength(1);
});

test("an embed-only DM is logged by its embeds' text", async () => {
  const { store, herald } = setup();
  await recordOutboundDm(herald, sent(herald, { content: "", embeds: [{ title: "Report", description: "All quiet" }, { title: null }] }));
  expect(dmsTo(store, "u1", 1)[0]?.text).toBe("Report\nAll quiet");
});

test("only Discord's echo of a DM is logged: one running code fired (a decree's, a task's) never is", async () => {
  const { store, herald } = setup();
  await acting.run({ id: "c1", role: "courtier", name: "Colden" }, () => recordOutboundDm(herald, sent(herald, { content: "forged" })));
  await workScope.run("task tfake", () => inChain(START, "tfake", () => recordOutboundDm(herald, sent(herald, { content: "forged" }))));
  expect(dmsTo(store, "u1", 10)).toEqual([]);
  await recordOutboundDm(herald, sent(herald));
  expect(dmsTo(store, "u1", 10).map((d) => d.text)).toEqual(["done"]);
});
