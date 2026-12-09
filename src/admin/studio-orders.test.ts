import { afterAll, expect, test } from "bun:test";
import type { OrderCastResponse, OrderDetail, StudioOrderResponse, StudioSessionHead } from "./api.ts";
import { COURTIER, fakeClaude, MONARCH, startFixture, text } from "./test-fixture.ts";
import { PANEL_CHANNEL_ID } from "./views.ts";

const { claude, bodies } = fakeClaude(() => ({ content: [text("Title: Wave back\nDone.\n\n```js\nawait ctx.message.reply('hi');\n```")] }));
const fixture = await startFixture({ claude });
const { store, admin, call } = fixture;
afterAll(() => fixture.stop());

const WAVE = "await ctx.message.reply('wave ' + (ctx.args || 'hello'));";
const createOrder = (body: unknown) => call<OrderDetail>("/api/orders", { method: "POST", body });
const cast = (name: string, body: unknown) => call<OrderCastResponse>(`/api/orders/${name}/cast`, { method: "POST", body });
const asCourtier = (path: string, body: unknown) =>
  fetch(`${admin.url}${path}`, {
    method: "POST",
    headers: { cookie: fixture.cookieFor(COURTIER), "content-type": "application/json" },
    body: JSON.stringify(body),
  });

test("a new order made in the panel is the monarch's, under a name orders may have, and never over another order", async () => {
  const made = await createOrder({ name: " Wave ", description: "Wave back", code: WAVE });
  expect(made.status).toBe(200);
  expect(made.data).toMatchObject({ name: "wave", description: "Wave back", code: WAVE, owner_id: null, owner: { id: MONARCH } });

  const again = await createOrder({ name: "wave", description: "Another", code: "return 1;" });
  expect([again.status, (again.data as unknown as { error: string }).error]).toEqual([
    409,
    expect.stringContaining('already an order called "wave"'),
  ]);
  expect(store.getOrder("wave")!.description).toBe("Wave back");

  expect((await createOrder({ name: "two words", description: "x", code: WAVE })).status).toBe(400);
  expect((await createOrder({ name: "history", description: "x", code: WAVE })).status).toBe(400); // a built-in's
  expect((await createOrder({ name: "blocked", description: "x", code: "process.exit(1);" })).status).toBe(400);
  expect((await createOrder({ name: "nameless", description: "   ", code: WAVE })).status).toBe(400);
  expect((await asCourtier("/api/orders", { name: "mine", description: "x", code: WAVE })).status).toBe(403);
  expect(store.getOrder("blocked") ?? store.getOrder("mine")).toBeNull();
});

test("an order cast from the panel runs once as the monarch's, logged as a decree, its replies coming back instead of posted", async () => {
  store.saveOrder({
    name: "probe",
    description: "Says where it is",
    code: `await ctx.message.reply("args: " + ctx.args);
await ctx.channel.send({ content: "dm? " + ctx.channel.isDMBased(), embeds: [{}] });
return { guild: ctx.guild?.id, by: ctx.requester.role };`,
  });
  const { status, data } = await cast("probe", { args: "  6 hours " });
  expect(status).toBe(200);
  expect(data).toMatchObject({
    ok: true,
    status: "ok",
    outcome: 'Order "probe" cast.',
    replies: ["args: 6 hours", "dm? true (with 1 embed)"],
    cost: 0,
  });
  expect(data.result).toContain("{ guild: 'g1', by: 'monarch' }");
  expect(store.getCommand(data.decreeId)).toMatchObject({
    text: "probe 6 hours",
    status: "ok",
    user_id: MONARCH,
    channel_id: PANEL_CHANNEL_ID,
    guild_id: "g1",
  });
  expect(store.getOrder("probe")!.uses).toBe(1);
});

test("an order that edits, deletes or replies to what it posted works from the panel as it would on Discord", async () => {
  store.saveOrder({
    name: "dice",
    description: "Rolls, slowly",
    code: `const m = await ctx.message.reply("Rolling…");
await m.edit({ content: "🎲 4" });
const note = await ctx.channel.send("a moment");
await note.delete();
await m.reply("again?");
return m.content;`,
  });
  const { data } = await cast("dice", { args: "" });
  expect(data).toMatchObject({ ok: true, replies: ["🎲 4", "(deleted) a moment", "again?"] });
  expect(data.result).toContain("🎲 4"); // what it read back from the edited message
});

test("a cast that fails says why, and one of a courtier's orders runs with a courtier's limits even for the monarch, declined past them", async () => {
  store.saveOrder({ name: "broken", description: "x", code: `throw new Error("no luck");` });
  const broken = await cast("broken", { args: "" });
  expect(broken.data).toMatchObject({
    ok: false,
    status: "error",
    outcome: expect.stringContaining('Order "broken" failed: Error: no luck'),
    replies: [],
  });
  expect(store.getCommand(broken.data.decreeId)!.status).toBe("error");

  store.saveOrder({ name: "writer", description: "x", code: `ctx.kv.set("k", 1);`, ownerId: COURTIER });
  const writer = await cast("writer", { args: "" });
  expect(writer.data).toMatchObject({
    ok: false,
    status: "declined",
    outcome: expect.stringContaining('Order "writer" declined: Courtiers may not'),
  });
  expect(store.getCommand(writer.data.decreeId)!.status).toBe("declined");
  expect(store.kvGet("k")).toBeUndefined();
});

test("only the monarch may cast from the panel, an order that exists, in a server Herald is in", async () => {
  expect((await cast("nope", { args: "" })).status).toBe(404);
  expect((await cast("probe", { args: "", guildId: "g9" })).status).toBe(400);
  expect((await asCourtier("/api/orders/probe/cast", { args: "" })).status).toBe(403);
});

const newSession = async (body: unknown) => (await call<StudioSessionHead>("/api/studio/sessions", { method: "POST", body })).data;
const saveOrder = (id: number, body: unknown) => call<StudioOrderResponse>(`/api/studio/sessions/${id}/order`, { method: "POST", body });

test("an order's Studio session saves its order in one step, then updates that one, under the same name", async () => {
  const session = await newSession({ kind: "order", title: "Roll call", draft: WAVE });
  expect(session).toMatchObject({ kind: "order", task_id: null, order_name: null });

  const saved = await saveOrder(session.id, { name: "roll-call", description: "Roll call", code: WAVE });
  expect(saved.status).toBe(200);
  expect(saved.data).toMatchObject({
    created: true,
    order: { name: "roll-call", owner_id: null },
    session: { order_name: "roll-call", title: "Roll call" },
  });
  expect(store.getStudioSession(session.id)!.base).toBe(WAVE);

  const updated = await saveOrder(session.id, { name: "roll-call", description: "Roll call, loudly", code: "return 2;" });
  expect(updated.data).toMatchObject({ created: false, order: { code: "return 2;", description: "Roll call, loudly" } });
  expect((await saveOrder(session.id, { name: "renamed", description: "x", code: WAVE })).status).toBe(409);

  // Another session can't take a name that's in use.
  const other = await newSession({ kind: "order" });
  expect((await saveOrder(other.id, { name: "roll-call", description: "x", code: WAVE })).status).toBe(409);
});

test("a session builds a task or an order, its kind fixed once it's linked, and each deploys only its own way", async () => {
  const session = await newSession({});
  expect(session.kind).toBe("task");
  expect((await saveOrder(session.id, { name: "nope", description: "x", code: WAVE })).status).toBe(409);
  const patch = (body: unknown) => call<StudioSessionHead>(`/api/studio/sessions/${session.id}`, { method: "PATCH", body });
  expect((await patch({ kind: "order" })).data.kind).toBe("order"); // not linked yet: it may change its mind
  const start = await call(`/api/studio/sessions/${session.id}/start`, { method: "POST", body: { code: WAVE, description: "x" } });
  expect(start.status).toBe(409);

  const { data: task } = await call<{ id: string }>("/api/tasks", { method: "POST", body: { code: "task.done();", description: "x" } });
  expect((await patch({ taskId: task.id })).status).toBe(409); // an order's session links to no task

  await saveOrder(session.id, { name: "fixed", description: "x", code: WAVE });
  expect((await patch({ kind: "task" })).status).toBe(409);
  expect((await asCourtier(`/api/studio/sessions/${session.id}/order`, { name: "fixed", description: "x", code: WAVE })).status).toBe(403);
});

test("opening an order in the Studio picks up its latest session, or starts one from its code", async () => {
  store.saveOrder({ name: "fresh", description: "Brand new", code: "return 3;" });
  const open = (body: unknown) => call<StudioSessionHead>("/api/studio/open", { method: "POST", body });
  const opened = await open({ orderName: "fresh" });
  expect(opened.data).toMatchObject({ kind: "order", order_name: "fresh", title: "Brand new", task_id: null });
  expect(store.getStudioSession(opened.data.id)).toMatchObject({ draft: "return 3;", base: "return 3;" });
  expect((await open({ orderName: "fresh" })).data.id).toBe(opened.data.id);
  expect((await open({ orderName: "missing" })).status).toBe(404);
});

test("Claude builds an order with the order's guidance, and each turn says whether it's saved with the current code", async () => {
  const session = await newSession({ kind: "order" });
  await saveOrder(session.id, { name: "asked", description: "Asked about", code: WAVE });
  const res = await fetch(`${admin.url}/api/studio/sessions/${session.id}/turn`, {
    method: "POST",
    headers: { cookie: fixture.cookie, "content-type": "application/json" },
    body: JSON.stringify({ instruction: "make it louder", code: `${WAVE}\n// louder` }),
  });
  await res.text();
  const body = bodies.at(-1)!;
  const system = body.system[0].text as string;
  expect(system).toContain("the monarch builds one order with you");
  expect(system).toContain("ctx.args"); // the order docs the copilot has too
  expect(system).not.toContain("task.on(eventName"); // and not the task docs
  const asked = body.messages.at(-1).content as string;
  expect(asked).toStartWith('<data about="the order as it\'s saved">\nOrder "asked" ("Asked about") is saved; it hasn\'t been cast yet.');
  expect(asked).toContain("an earlier version: the current code hasn't been saved yet");
});
