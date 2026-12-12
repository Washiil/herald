import { afterAll, expect, test } from "bun:test";
import { bus } from "../util/events.ts";
import type { GuildsResponse, StudioSessionHead, StudioStartResponse, TaskEditResponse } from "./api.ts";
import { createTask } from "./tasks.ts";
import { COURTIER, fakeClaude, fixtureHerald, startFixture, text } from "./test-fixture.ts";

const { claude, bodies } = fakeClaude(() => ({ content: [text("Looks fine.")] }));
const fixture = await startFixture({ claude });
const { store, herald, admin, call, get } = fixture;
afterAll(() => fixture.stop());

const RINGS = `task.on("messageCreate", () => { task.state.rung = (task.state.rung ?? 0) + 1; });`;
/** Starts a task from a fresh Studio session of `userId`'s (the monarch's if left out), as the panel does. */
async function create(body: unknown, userId?: string) {
  const session = store.createStudioSession({ title: "", guildId: null, draft: "", base: null, userId });
  const res = await fetch(`${admin.url}/api/studio/sessions/${session.id}/start`, {
    method: "POST",
    headers: { cookie: userId ? fixture.cookieFor(userId) : fixture.cookie, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return { status: res.status, data: (await res.json()) as StudioStartResponse & { problems?: unknown[] } };
}

/** Makes a task of the monarch's as the Studio's start does, but keeps one whose setup failed (the start discards it). */
async function made(code: string, description: string) {
  const task = await createTask(herald, { code, description }, herald.monarch("admin UI"));
  if (task instanceof Response) throw new Error(await task.text());
  return task;
}

test("a task made in the panel is the monarch's, in the home server unless told, and starts as a decree's would", async () => {
  const { status, data } = await create({ code: RINGS, description: "  Count messages  " });
  expect([status, data.outcome]).toEqual([200, "running"]);
  expect(herald.tasks.has(data.id!)).toBe(true);
  expect(store.getTask(data.id!)).toMatchObject({
    description: "Count messages",
    code: RINGS,
    owner_id: null,
    guild_id: "g1",
    command_id: null,
    status: "active",
  });

  expect((await create({ code: RINGS, description: "There", guildId: "g1" })).data.outcome).toBe("running");
  expect((await create({ code: RINGS, description: "Nowhere", guildId: "g9" })).status).toBe(400);
});

test("a setup that fails leaves the task errored, not running, with what went wrong; one that finishes says so", async () => {
  const failed = await made(`throw new Error("bad setup");`, "Broken");
  expect(failed).toMatchObject({ outcome: "failed", result: expect.stringContaining("bad setup") });
  expect(store.getTask(failed.id)).toMatchObject({ status: "error", last_error: expect.stringContaining("bad setup") });
  expect(herald.tasks.has(failed.id)).toBe(false);

  const finished = await made("task.done();", "Once");
  expect(finished.outcome).toBe("finished");
  expect(store.getTask(finished.id)!.status).toBe("done");
});

test("code that can't run is refused before anything is saved, as is a missing description, a courtier's too", async () => {
  const before = store.activeTasks().length;
  const blocked = await create({ code: "process.exit(1);", description: "No" });
  expect([blocked.status, blocked.data.problems?.length]).toEqual([400, 1]);
  expect((await create({ code: "let x = ;", description: "No" })).status).toBe(400);
  expect((await create({ code: RINGS, description: "   " })).status).toBe(400);
  expect((await create({ code: "process.exit(1);", description: "Mine" }, COURTIER)).status).toBe(400);
  expect(store.activeTasks().length).toBe(before);
});

test("the panel lists the servers Herald is in, and which is home", async () => {
  expect(await get<GuildsResponse>("/api/guilds")).toEqual([{ id: "g1", name: "Kingdom", icon: null, home: true }]);
});

test("a session links to the task it started and the server it's in; only ones that exist", async () => {
  const taskId = (await create({ code: RINGS, description: "Linked" })).data.id!;
  const session = store.createStudioSession({ taskId: null, title: "Linked", guildId: null, draft: RINGS, base: null });
  const patch = (body: unknown) => call<StudioSessionHead>(`/api/studio/sessions/${session.id}`, { method: "PATCH", body });
  expect((await patch({ taskId: "nope" })).status).toBe(400);
  expect((await patch({ guildId: "g9" })).status).toBe(400);
  expect((await patch({ taskId, base: RINGS, guildId: "g1" })).data).toMatchObject({ task_id: taskId, guild_id: "g1" });
  expect(store.getStudioSession(session.id)).toMatchObject({ task_id: taskId, base: RINGS });
});

test("each turn on a linked session tells Claude how its task is doing, apart from the code; an unlinked one doesn't", async () => {
  const taskId = (await create({ code: RINGS, description: "Watched" })).data.id!;
  store.setTaskStatus(taskId, "active", "TypeError: boom at line 3");
  bus.emit("task.run", { id: taskId, ms: 3, ok: false, error: "TypeError: boom at line 3" });
  const linked = store.createStudioSession({ taskId, title: "Watched", guildId: "g1", draft: RINGS, base: RINGS });
  const turn = async (id: number, code: string) => {
    const res = await fetch(`${admin.url}/api/studio/sessions/${id}/turn`, {
      method: "POST",
      headers: { cookie: fixture.cookie, "content-type": "application/json" },
      body: JSON.stringify({ instruction: "why does it fail?", code }),
    });
    expect(res.status).toBe(200);
    await res.text(); // the whole reply
    return bodies.at(-1)!.messages.at(-1).content as string;
  };

  const asked = await turn(linked.id, `${RINGS}\n// edited`);
  expect(asked).toStartWith('<data about="the task as it runs now">\n');
  expect(asked).toContain(`Task ${taskId} ("Watched") is running`);
  expect(asked).toContain("an earlier version: the current code hasn't been deployed yet");
  expect(asked).toContain("Last error: TypeError: boom at line 3");
  expect(asked).toMatch(/Latest failed runs:\n- \S+: TypeError: boom at line 3/);
  expect(asked.indexOf('<data about="the current code">')).toBeGreaterThan(asked.indexOf("</data>")); // its own fence, before the code's

  const unlinked = store.createStudioSession({ taskId: null, title: "New", guildId: "g1", draft: "", base: null });
  expect(await turn(unlinked.id, RINGS)).toStartWith('<data about="the current code">');
});

test("starting a session's task links the session in the same step; a failed setup leaves no task behind", async () => {
  const session = store.createStudioSession({ taskId: null, title: "", guildId: null, draft: RINGS, base: null });
  const start = (body: unknown) => call<StudioStartResponse>(`/api/studio/sessions/${session.id}/start`, { method: "POST", body });

  const tasksBefore = store.db.query("SELECT COUNT(*) AS n FROM tasks").get() as { n: number };
  const failed = await start({ code: `throw new Error("no channel named #bells");`, description: "Broken bells" });
  expect(failed.data).toMatchObject({
    outcome: "failed",
    id: null,
    result: expect.stringContaining("no channel named #bells"),
    session: { task_id: null },
  });
  expect(store.db.query("SELECT COUNT(*) AS n FROM tasks").get()).toEqual(tasksBefore); // the errored row is gone

  const started = await start({ code: RINGS, description: "Bells" });
  const id = started.data.id!;
  expect(typeof id).toBe("string");
  expect(started.data.outcome).toBe("running");
  expect(started.data.session).toMatchObject({ task_id: id, guild_id: "g1", title: "Bells" });
  expect(store.getStudioSession(session.id)).toMatchObject({ task_id: id, base: RINGS }); // no PATCH needed
  expect(herald.tasks.has(id)).toBe(true);

  expect((await start({ code: RINGS, description: "Bells again" })).status).toBe(409); // it's running: update it instead
  store.setTaskStatus(id, "done");
  expect((await start({ code: RINGS, description: "Bells again" })).data.outcome).toBe("running"); // ended: start again
});

test("a session cannot disappear during a start and leave a running task behind", async () => {
  const session = store.createStudioSession({ title: "", guildId: null, draft: RINGS, base: null });
  const path = `/api/studio/sessions/${session.id}`;
  const build = herald.buildCtx.bind(herald);
  const entered = Promise.withResolvers<void>();
  const gate = Promise.withResolvers<void>();
  herald.buildCtx = async (input) => {
    entered.resolve();
    await gate.promise;
    return build(input);
  };
  const start = call<StudioStartResponse>(`${path}/start`, { method: "POST", body: { code: RINGS, description: "Bells" } });
  try {
    await entered.promise;
    expect((await call(path, { method: "DELETE" })).status).toBe(409);
  } finally {
    herald.buildCtx = build;
    gate.resolve();
    await start;
  }
  const { status, data } = await start;
  expect(status).toBe(200);
  expect(store.getStudioSession(session.id)?.task_id).toBe(data.id);
  expect((await call(path, { method: "DELETE" })).status).toBe(200);
});

test("an errored task that has run is never discarded", () => {
  store.insertTask({ id: "tran", description: "ran once", code: "1", commandId: null });
  store.recordTaskRun("tran");
  store.setTaskStatus("tran", "error", "boom");
  expect(store.discardFailedTask("tran")).toBe(false);
  store.insertTask({ id: "tlive", description: "fine", code: "1", commandId: null });
  expect(store.discardFailedTask("tlive")).toBe(false);
  expect([store.getTask("tran"), store.getTask("tlive")].every(Boolean)).toBe(true);
});

test("renaming a task changes its description and nothing else: its setup doesn't run again", async () => {
  const { data } = await create({ code: "task.state.setups = (task.state.setups ?? 0) + 1;", description: "Counts setups" });
  const id = data.id!;
  store.setTaskStatus(id, "active", "an old error");
  const res = await call<TaskEditResponse>(`/api/tasks/${id}`, { method: "PUT", body: { description: "Counts its setups" } });
  expect(res.data).toEqual({ applied: "renamed", rolledBack: false, result: null, running: true });
  expect(store.getTask(id)).toMatchObject({ description: "Counts its setups", last_error: "an old error" });
  expect(JSON.parse(store.getTask(id)!.state)).toEqual({ setups: 1 });
  expect((await call(`/api/tasks/${id}`, { method: "PUT", body: {} })).status).toBe(400);
});

test("a panel task in a second server is set up in that server again after a restart, not the home one", async () => {
  const { herald: booted, client, store: db } = fixtureHerald();
  client.guilds.cache.set("g2", { id: "g2", name: "Second", channels: { cache: new Map() }, members: { fetch: async () => null } });
  db.insertTask({ id: "tg2", description: "where am I", code: "task.state.guild = ctx.guild?.id;", commandId: null, guildId: "g2" });
  await booted.tasks.restoreAll();
  expect(JSON.parse(db.getTask("tg2")!.state)).toEqual({ guild: "g2" });
  booted.tasks.pauseAll();
});
