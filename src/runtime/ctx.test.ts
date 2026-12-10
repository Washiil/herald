import { expect, test } from "bun:test";
import { CourtierForbiddenError, type Requester } from "../court/index.ts";
import { openDb, Store } from "../db/index.ts";
import { Personas } from "../discord/personas.ts";
import { buildCtx } from "./ctx.ts";

const MONARCH: Requester = { id: "m", role: "monarch", name: "Queen" };
const COURTIER: Requester = { id: "c1", role: "courtier", name: "Colden" };

function setup(requester: Requester) {
  const store = new Store(openDb(":memory:"));
  const cancelled: string[] = [];
  const owners: Record<string, string | null> = { tm: null, tc: "c1" };
  const tasks = {
    list: () => Object.keys(owners).map((id) => ({ id, description: id, ownerId: owners[id] ?? null, guildId: null })),
    peek: (id: string) => (id in owners ? { of: id } : null),
    ownerOf: (id: string) => (id in owners ? owners[id] : undefined),
    cancel: (id: string) => cancelled.push(id) > 0,
  };
  const ctx = buildCtx({
    client: {} as any,
    claude: {} as any,
    store,
    monarchId: "m",
    tasks,
    personas: new Personas({ channels: { cache: new Map() } } as never),
    requester,
    guild: null,
    channel: null,
  });
  return { store, cancelled, ctx };
}

test("the monarch's ctx has full kv, db and task access", async () => {
  const { store, cancelled, ctx: pending } = setup(MONARCH);
  const ctx = await pending;
  expect([ctx.message, ctx.monarch, await ctx.findMember("zed")]).toEqual([null, null, []]);
  ctx.kv.set("k", 1);
  expect(store.kvGet("k")).toBe(1);
  expect(ctx.db.query("SELECT COUNT(*) AS n FROM kv").get()).toEqual({ n: 1 });
  ctx.tasks.cancel("tc");
  expect(cancelled).toEqual(["tc"]);
});

test("a courtier's ctx: read-only kv, guarded db, only their own tasks, and personas as the monarch has them", async () => {
  const { store, cancelled, ctx: pending } = setup(COURTIER);
  const ctx = await pending;
  store.kvSet("k", 1);
  expect(ctx.kv.get("k")).toBe(1);
  expect(() => ctx.kv.set("k", 2)).toThrow(CourtierForbiddenError);
  expect(() => ctx.kv.delete("k")).toThrow(CourtierForbiddenError);
  expect(() => ctx.db.query("SELECT * FROM kv").all()).toThrow(CourtierForbiddenError);
  expect(() => ctx.tasks.cancel("tm")).toThrow(CourtierForbiddenError);
  expect(() => ctx.tasks.cancel("tx")).toThrow(CourtierForbiddenError);
  ctx.tasks.cancel("tc");
  expect(cancelled).toEqual(["tc"]);
  expect(ctx.tasks.list()).toHaveLength(2);
  expect([ctx.tasks.peek("tm"), ctx.tasks.peek("tx")]).toEqual([{ of: "tm" }, null]); // anyone's, as for the monarch
  // Posting as a persona works as for the monarch: in a channel without webhooks, a message headed with the name.
  const sent: unknown[] = [];
  const dm = { id: "d1", isThread: () => false, isSendable: () => true, send: async (o: unknown) => sent.push(o) };
  await ctx.persona({ name: "Viv" }).send(dm as never, "woof");
  expect(sent).toEqual([{ content: "**Viv**: woof" }]);
});
