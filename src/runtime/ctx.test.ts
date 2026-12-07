import { expect, test } from "bun:test";
import { CourtierForbiddenError, type Requester } from "../court/index.ts";
import { openDb, Store } from "../db/index.ts";
import { buildCtx } from "./ctx.ts";

const MONARCH: Requester = { id: "m", role: "monarch", name: "Queen" };
const COURTIER: Requester = { id: "c1", role: "courtier", name: "Colden" };

function setup(requester: Requester) {
  const store = new Store(openDb(":memory:"));
  const cancelled: string[] = [];
  const owners: Record<string, string | null> = { tm: null, tc: "c1" };
  const tasks = {
    list: () => Object.keys(owners).map((id) => ({ id, description: id, ownerId: owners[id] ?? null, guildId: null })),
    ownerOf: (id: string) => (id in owners ? owners[id] : undefined),
    cancel: (id: string) => cancelled.push(id) > 0,
  };
  const ctx = buildCtx({
    client: {} as any,
    claude: {} as any,
    store,
    monarchId: "m",
    tasks,
    requester,
    guild: null,
    channel: null,
    args: "6 hours",
  });
  return { store, cancelled, ctx };
}

test("the monarch's ctx has full kv, db and task access", async () => {
  const { store, cancelled, ctx: pending } = setup(MONARCH);
  const ctx = await pending;
  expect([ctx.args, ctx.message, ctx.monarch, await ctx.findMember("zed")]).toEqual(["6 hours", null, null, []]);
  ctx.kv.set("k", 1);
  expect(store.kvGet("k")).toBe(1);
  expect(ctx.db.query("SELECT COUNT(*) AS n FROM kv").get()).toEqual({ n: 1 });
  ctx.tasks.cancel("tc");
  expect(cancelled).toEqual(["tc"]);
});

test("a courtier's ctx: read-only kv, guarded db, and only their own tasks", async () => {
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
});
