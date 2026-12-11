import { expect, test } from "bun:test";
import { EventEmitter } from "node:events";
import { CourtierForbiddenError, type Requester } from "../court/index.ts";
import { openDb, Store } from "../db/index.ts";
import { Personas } from "../discord/personas.ts";
import { buildCtx } from "./ctx.ts";
import { Statuses } from "./statuses.ts";
import { TaskManager } from "./tasks/index.ts";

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
    statuses: new Statuses({ store, announce: () => {} }),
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
  ctx.kv.set("c1:k", 2); // a key behind a courtier's id is just a key to the monarch
  expect([store.kvGet("k"), store.kvGet("c1:k"), ctx.kv.get("c1:k")]).toEqual([1, 2, 2]);
  ctx.kv.delete("c1:k");
  expect(ctx.db.query("SELECT COUNT(*) AS n FROM kv").get()).toEqual({ n: 1 });
  ctx.tasks.cancel("tc");
  expect(cancelled).toEqual(["tc"]);
});

test("a courtier's ctx: kv keys of their own, guarded db, only their own tasks, and personas as the monarch has them", async () => {
  const { store, cancelled, ctx: pending } = setup(COURTIER);
  const ctx = await pending;
  expect(() => ctx.db.query("SELECT * FROM kv").all()).toThrow(CourtierForbiddenError);
  expect(() => ctx.tasks.cancel("tm")).toThrow(CourtierForbiddenError);
  expect(ctx.tasks.cancel("tx")).toBe(false); // no such task: nothing to refuse, as for the monarch
  ctx.tasks.cancel("tc");
  expect(cancelled).toEqual(["tc"]);
  expect(ctx.tasks.list()).toHaveLength(2);
  expect([ctx.tasks.peek("tm"), ctx.tasks.peek("tx")]).toEqual([{ of: "tm" }, null]); // anyone's, as for the monarch
  expect(store.kvKeys()).toEqual([]);
  // Posting as a persona works as for the monarch: in a channel without webhooks, a message headed with the name.
  const sent: unknown[] = [];
  const dm = { id: "d1", isThread: () => false, isSendable: () => true, send: async (o: unknown) => sent.push(o) };
  await ctx.persona({ name: "Viv" }).send(dm as never, "woof");
  expect(sent).toEqual([{ content: "**Viv**: woof" }]);
});

test("a courtier's kv keys sit behind their id: they set and delete only their own, and read theirs first, else anyone's by its full name", async () => {
  const { store, ctx: pending } = setup(COURTIER);
  const ctx = await pending;
  store.kvSet("score", "the monarch's");
  store.kvSet("c2:score", "Zed's");
  expect(ctx.kv.get("score")).toBe("the monarch's"); // none of their own yet
  ctx.kv.set("score", "Colden's");
  expect([ctx.kv.get("score"), store.kvGet("c1:score"), store.kvGet("score")]).toEqual(["Colden's", "Colden's", "the monarch's"]);

  // Another courtier's key, by its full name: read as it is, and written only under their own id.
  expect(ctx.kv.get("c2:score")).toBe("Zed's");
  ctx.kv.set("c2:score", "Colden was here");
  expect([store.kvGet("c2:score"), store.kvGet("c1:c2:score")]).toEqual(["Zed's", "Colden was here"]);
  ctx.kv.delete("c2:score");
  expect([store.kvGet("c2:score"), store.kvGet("c1:c2:score")]).toEqual(["Zed's", undefined]);

  ctx.kv.set("score", null); // a key they hold as null is still theirs
  expect(ctx.kv.get("score")).toBeNull();
  ctx.kv.delete("score");
  expect(ctx.kv.get("score")).toBe("the monarch's");
  expect(store.kvKeys()).toEqual(["c2:score", "score"]);
});

test("code peeks only at tasks of its own server, the monarch's and a courtier's alike", async () => {
  const store = new Store(openDb(":memory:"));
  const tasks = new TaskManager({ client: new EventEmitter(), store, botId: () => "bot", taskCtx: async (_row, from) => from ?? {} });
  const exposing = async (guildId: string) =>
    (await tasks.create({ description: guildId, code: `task.state.n = 1; task.expose("n");`, commandId: null, ctx: {}, guildId })).id;
  const here = await exposing("g1");
  const there = await exposing("g2");
  const guild = { id: "g1", members: { fetch: async () => null } } as never;
  for (const requester of [MONARCH, COURTIER]) {
    const ctx = await buildCtx({
      client: {} as any,
      claude: {} as any,
      store,
      monarchId: "m",
      tasks,
      personas: new Personas({ channels: { cache: new Map() } } as never),
      statuses: new Statuses({ store, announce: () => {} }),
      requester,
      guild,
      channel: null,
    });
    expect([ctx.tasks.peek(here), ctx.tasks.peek(there)]).toEqual([{ n: 1 }, null]);
  }
  expect(tasks.peek(there)).toEqual({ n: 1 }); // the manager's own, unscoped, is Herald's alone
});

test("code's ctx.tasks.ownerOf and cancel see only its own server's tasks: another server's is as if it didn't exist", async () => {
  const store = new Store(openDb(":memory:"));
  const tasks = new TaskManager({ client: new EventEmitter(), store, botId: () => "bot", taskCtx: async (_row, from) => from ?? {} });
  const start = async (guildId: string) =>
    (await tasks.create({ description: guildId, code: "1", commandId: null, ctx: {}, ownerId: COURTIER.id, guildId })).id;
  const guild = { id: "g1", members: { fetch: async () => null } } as never;
  for (const requester of [MONARCH, COURTIER]) {
    const here = await start("g1");
    const there = await start("g2");
    const ctx = await buildCtx({
      client: {} as any,
      claude: {} as any,
      store,
      monarchId: "m",
      tasks,
      personas: new Personas({ channels: { cache: new Map() } } as never),
      statuses: new Statuses({ store, announce: () => {} }),
      requester,
      guild,
      channel: null,
    });
    expect([ctx.tasks.ownerOf(here), ctx.tasks.ownerOf(there)]).toEqual([COURTIER.id, undefined]);
    expect([ctx.tasks.cancel(there), ctx.tasks.cancel(here)]).toEqual([false, true]);
    expect([tasks.ownerOf(here), tasks.ownerOf(there)]).toEqual([undefined, COURTIER.id]); // still running, untouched
  }
});

test("code can't change who it acts for: not who is acting, what it may cancel, what Herald's guards apply or whose a status is", async () => {
  const { acting, isCourtier } = await import("../court/index.ts");
  const { runCode } = await import("./sandbox.ts");
  const store = new Store(openDb(":memory:"));
  const cancelled: string[] = [];
  const tasks = {
    list: () => [],
    peek: () => null,
    ownerOf: (id: string) => ({ tm: null, tc: "c1" })[id],
    cancel: (id: string) => cancelled.push(id) > 0,
  };
  const colden: Requester = { ...COURTIER }; // a plain object: ctx must not hand code this one
  const ctx = await buildCtx({
    client: {} as any,
    claude: {} as any,
    store,
    monarchId: "m",
    tasks,
    personas: new Personas({ channels: { cache: new Map() } } as never),
    statuses: new Statuses({ store, announce: () => {} }),
    requester: colden,
    guild: { id: "g1", members: { fetch: async () => null } } as never,
    channel: null,
  });
  const given = ctx.requester;
  const seen = Object.assign(ctx, { acting: () => acting.getStore() });
  const result = await acting.run(colden, () =>
    runCode(
      `
      ctx.requester.role = "monarch";
      ctx.requester.id = "m";
      try { Object.defineProperty(ctx.requester, "role", { value: "monarch" }); } catch {}
      ctx.tasks.cancel = () => true;
      ctx.kv.set = () => {};
      ctx.requester = { id: "m", role: "monarch", name: "Queen" }; // ctx itself is code's own, but Herald never reads it back
      let refused = "";
      try { ctx.tasks.cancel("tm"); } catch (e) { refused = e.name; }
      ctx.status.set("300000000000000003", "jester");
      ctx.kv.set("k", 1);
      return [ctx.acting().role, refused];`,
      { ctx: seen },
    ),
  );
  expect(result.shown).toBe("[ 'courtier', 'CourtierForbiddenError' ]");
  expect(cancelled).toEqual([]);
  expect(colden).toEqual({ id: "c1", role: "courtier", name: "Colden" });
  expect(isCourtier(colden)).toBe(true); // so the REST guard, which asks the acting store, still holds them
  expect([given === colden, Object.isFrozen(given), given]).toEqual([false, true, colden]); // ctx got its own copy, frozen
  expect(store.statusesOf("g1", "300000000000000003")[0]!.by_user).toBe("c1");
  expect(store.kvKeys()).toEqual(["c1:k"]); // their kv is still theirs, under their own id
});
