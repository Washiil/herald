import { afterAll, expect, test } from "bun:test";
import type { StudioSessionDetail, StudioSessionHead, StudioSessionsResponse } from "./api.ts";
import { COURTIER, MONARCH, startFixture } from "./test-fixture.ts";

const fixture = await startFixture();
const { store, admin, call, get } = fixture;
afterAll(() => fixture.stop());

const create = async (body: unknown = {}) => (await call<StudioSessionHead>("/api/studio/sessions", { method: "POST", body })).data;
const patch = (id: number, body: unknown) => call<StudioSessionHead>(`/api/studio/sessions/${id}`, { method: "PATCH", body });

test("a new task's session starts where DM decrees act, and keeps its draft out of everything but its own page", async () => {
  const made = await create({ title: "Bell for Colden", draft: "task.on('messageCreate', () => {});" });
  expect(made).toEqual({
    id: made.id,
    kind: "task",
    task_id: null,
    title: "Bell for Colden",
    guild_id: "g1",
    model: null,
    effort: null,
    created_at: expect.any(Number),
    updated_at: made.created_at,
    user_id: null,
  });
  expect(made).not.toHaveProperty("draft");
  expect(made).not.toHaveProperty("base");

  const detail = await get<StudioSessionDetail>(`/api/studio/sessions/${made.id}`);
  expect(detail).toMatchObject({ id: made.id, draft: "task.on('messageCreate', () => {});", base: null, messages: [] });
  const listed = (await get<StudioSessionsResponse>("/api/studio/sessions")).find((s) => s.id === made.id);
  expect(listed).toEqual({ ...made, messages: 0, cost: 0, owner: { id: MONARCH, name: "queen", avatar: "https://cdn.example/queen.png" } });

  expect((await create()).title).toBe(""); // nothing typed yet is fine: the panel only makes one once something is
  expect((await call(`/api/studio/sessions/999999`)).status).toBe(404);
});

test("sessions are listed touched-last first, with their chat's length and cost", async () => {
  const older = await create({ title: "older" });
  await create({ title: "newer" });
  store.addStudioMessage({ session_id: older.id, role: "assistant", text: "Here.", code: "1", cost_usd: 0.25 }, Date.now() + 60_000);
  const list = await get<StudioSessionsResponse>("/api/studio/sessions?limit=2");
  expect(list.map((s) => [s.title, s.messages, s.cost])).toEqual([
    ["older", 1, 0.25],
    ["newer", 0, 0],
  ]);
  expect((await call("/api/studio/sessions?limit=0")).status).toBe(400);
});

test("a save changes only what it sends, and refuses nothing to change, an unknown model and oversized code", async () => {
  const { id } = await create({ title: "t", draft: "a" });
  const saved = await patch(id, { draft: "b" });
  expect(saved.status).toBe(200);
  expect(saved.data).not.toHaveProperty("draft");
  expect(await get<StudioSessionDetail>(`/api/studio/sessions/${id}`)).toMatchObject({ title: "t", draft: "b" });
  expect((await patch(id, { base: "live", draft: "live" })).status).toBe(200); // the task changed and the untouched draft followed
  expect(await get<StudioSessionDetail>(`/api/studio/sessions/${id}`)).toMatchObject({ draft: "live", base: "live" });

  expect((await patch(id, { title: "  Renamed  " })).data.title).toBe("Renamed");
  expect((await patch(id, { model: "claude-haiku-5-5", effort: "low" })).data).toMatchObject({ model: "claude-haiku-5-5", effort: "low" });
  expect((await patch(id, { model: null, effort: null })).data).toMatchObject({ model: null, effort: null });

  expect((await patch(id, {})).status).toBe(400);
  expect((await patch(id, { model: "gpt-9" })).status).toBe(400);
  expect((await patch(id, { effort: "huge" })).status).toBe(400);
  expect((await patch(id, { draft: "x".repeat(100_001) })).status).toBe(400);
  expect((await patch(999999, { draft: "x" })).status).toBe(404);
});

test("opening a task in the Studio resumes its latest session, or starts one from its description and code", async () => {
  store.insertTask({ id: "tstudio", description: "Ring a bell", code: "task.on('x', () => 1);", commandId: null, guildId: "g1" });
  const open = () => call<StudioSessionHead>("/api/studio/open", { method: "POST", body: { taskId: "tstudio" } });

  const first = await open();
  expect(first.data).toMatchObject({ task_id: "tstudio", title: "Ring a bell", guild_id: "g1" });
  const opened = await get<StudioSessionDetail>(`/api/studio/sessions/${first.data.id}`);
  expect([opened.draft, opened.base]).toEqual(["task.on('x', () => 1);", "task.on('x', () => 1);"]); // the draft matches the live code
  expect(first.data).not.toHaveProperty("base");
  expect((await open()).data.id).toBe(first.data.id);

  expect((await call("/api/studio/open", { method: "POST", body: { taskId: "nope" } })).status).toBe(404);
  expect((await call("/api/studio/open", { method: "POST", body: { taskId: "t".repeat(65) } })).status).toBe(400);
});

test("deleting a session takes its chat with it and leaves its task alone", async () => {
  store.insertTask({ id: "tkeep", description: "Keep me", code: "1", commandId: null });
  const { data } = await call<StudioSessionHead>("/api/studio/open", { method: "POST", body: { taskId: "tkeep" } });
  store.addStudioMessage({ session_id: data.id, role: "user", text: "hi", code: "1", cost_usd: 0 });

  expect(await call(`/api/studio/sessions/${data.id}`, { method: "DELETE" })).toEqual({ status: 200, data: { deleted: true } });
  expect(store.getStudioSession(data.id)).toBeNull();
  expect(store.studioMessages(data.id)).toEqual([]);
  expect(store.getTask("tkeep")).toMatchObject({ status: "active", code: "1" });
  expect((await call(`/api/studio/sessions/${data.id}`, { method: "DELETE" })).status).toBe(404);
});

test("a courtier can't list or read the monarch's sessions, drafts included: to them there's no such session", async () => {
  const { id } = await create({ draft: "secret plans" });
  const asCourtier = async <T>(path: string) => {
    const res = await fetch(admin.url + path, { headers: { cookie: fixture.cookieFor(COURTIER) } });
    return { status: res.status, data: (await res.json()) as T };
  };
  expect((await asCourtier<StudioSessionsResponse>("/api/studio/sessions")).data.some((s) => s.id === id)).toBe(false);
  expect(await asCourtier(`/api/studio/sessions/${id}`)).toEqual({ status: 404, data: { error: "No such Studio session." } });
});
