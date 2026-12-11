import { afterAll, expect, setSystemTime, test } from "bun:test";
import { EventEmitter } from "node:events";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { acting, START } from "../court/index.ts";
import { buildCtx } from "../runtime/ctx.ts";
import { TaskBus } from "../runtime/tasks/bus.ts";
import { TaskRun } from "../runtime/tasks/run.ts";
import { bus, type HeraldEvents } from "../util/events.ts";
import type { ApiError, CodeProblem, TaskEditResponse, ValidateResponse } from "./api.ts";
import { COURTIER, MONARCH, nextEvent, startFixture } from "./test-fixture.ts";

const TYPES_FILE = resolve(import.meta.dir, "editor/herald-env.d.ts");

const fixture = await startFixture();
const { store, herald, client, call } = fixture;
afterAll(() => fixture.stop());

/** Code for a task that writes `tag:<message id>` to kv "last" on each message. */
const tagging = (tag: string) => `task.on("messageCreate", (m) => { ctx.kv.set("last", "${tag}:" + m.id); });`;

/** Sends a message event and waits for task `id` to handle it. */
async function message(id: string, messageId: string): Promise<HeraldEvents["task.run"]> {
  const ran = nextEvent("task.run", (e) => e.id === id);
  client.emit("messageCreate", { id: messageId, author: { id: "someone" } });
  return ran;
}

const newTask = async (code: string, ownerId?: string) =>
  (
    await herald.tasks.create({
      description: "test",
      code,
      commandId: null,
      ctx: await herald.buildCtx({ requester: herald.monarch(), guild: null, channel: null }),
      ownerId,
    })
  ).id;

const put = (id: string, body: unknown) => call<TaskEditResponse>(`/api/tasks/${id}`, { method: "PUT", body });

test("validation flags blocked code and syntax errors, with where they are, and runs nothing", async () => {
  const check = async (code: string) => (await call<ValidateResponse>("/api/code/validate", { method: "POST", body: { code } })).data;
  expect(await check("return 1 + 1;")).toEqual({ ok: true, problems: [] });

  const blocked = await check(`const a = 1;\n  return process.env;`);
  expect(blocked.ok).toBe(false);
  expect(blocked.problems).toEqual([{ kind: "blocked", message: expect.stringContaining("`process`"), line: 2, column: 10 }]);

  const broken = await check("const a = 1;\nlet x = ;");
  expect(broken.problems).toEqual([{ kind: "syntax", message: expect.any(String), line: 2, column: 9 }]);
  const unfinished = (await check(`task.on("x", () => {`)).problems as CodeProblem[];
  expect(unfinished).toEqual([{ kind: "syntax", message: expect.any(String), line: 1 }]);

  const both = await check("process.exit(\n");
  expect(both.problems.map((p) => p.kind)).toEqual(["blocked", "syntax"]);
  expect((await call("/api/code/validate", { method: "POST", body: { code: "x".repeat(100_001) } })).status).toBe(400);
});

test("checking code never runs it, not even a macro import smuggled past the function's closing brace", async () => {
  const dir = mkdtempSync(join(tmpdir(), "herald-macro-"));
  const mark = join(dir, "ran");
  try {
    const payload = `}\nimport { writeFileSync } from "node:fs" with { type: "macro" };\nwriteFileSync(${JSON.stringify(mark)}, "ran");\n{`;
    const { data } = await call<ValidateResponse>("/api/code/validate", { method: "POST", body: { code: payload } });
    expect(data).toEqual({ ok: false, problems: [{ kind: "syntax", message: expect.stringContaining("closes its function early") }] });
    store.insertTask({ id: "tmacro", description: "d", code: "1", commandId: null });
    const saved = await call<ApiError>("/api/tasks/tmacro", { method: "PUT", body: { code: payload } });
    expect([saved.status, saved.data.problems?.map((p) => p.kind)]).toEqual([400, ["syntax"]]);
    expect(existsSync(mark)).toBe(false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a live update swaps the code; the new behaviour runs, and only one status event goes out", async () => {
  const id = await newTask(tagging("old"));
  await message(id, "1");
  expect(store.kvGet("last")).toBe("old:1");

  const statuses: string[] = [];
  const off = bus.on("task.status", (e) => void (e.id === id && statuses.push(e.status)));
  const { status, data } = await put(id, { code: tagging("new"), description: "tags anew", state: { seen: 1 } });
  off();
  expect(status).toBe(200);
  expect(data).toMatchObject({ applied: "live", rolledBack: false, running: true, result: expect.stringContaining("OK") });
  expect(statuses).toEqual(["active"]);
  await message(id, "2");
  expect(store.kvGet("last")).toBe("new:2");
  expect(store.getTask(id)).toMatchObject({ description: "tags anew", state: JSON.stringify({ seen: 1 }) });
});

test("state keys alone rerun the task's current code with them set, keeping its other progress", async () => {
  const id = await newTask(`task.state.runs = (task.state.runs ?? 0) + 1; ${tagging("s")}`);
  const { status, data } = await put(id, { state: { goal: 5 } });
  expect([status, data.applied, data.rolledBack]).toEqual([200, "live", false]);
  expect(JSON.parse(store.getTask(id)!.state)).toEqual({ runs: 2, goal: 5 });
  expect(store.getTask(id)!.code).toContain('"s:"');
  expect((await put(id, {})).status).toBe(400); // nothing to change

  // A dormant task saves state for its next start, keeping its code and last error.
  store.insertTask({ id: "tstat", description: "dormant", code: "1", commandId: null });
  store.setTaskStatus("tstat", "active", "Error: it broke");
  expect((await put("tstat", { state: { left: 2 } })).data.applied).toBe("saved");
  expect(store.getTask("tstat")).toMatchObject({ code: "1", last_error: "Error: it broke", state: JSON.stringify({ left: 2 }) });
});

test("a setup that fails rolls back, and the old code keeps running", async () => {
  const id = await newTask(tagging("kept"));
  const { data } = await put(id, { code: `${tagging("broken")}\nthrow new Error("bad edit");` });
  expect(data).toMatchObject({ applied: "live", rolledBack: true, running: true, result: expect.stringContaining("bad edit") });
  await message(id, "3");
  expect(store.kvGet("last")).toBe("kept:3");
});

test("code that can't run is refused before anything changes", async () => {
  const id = await newTask(tagging("safe"));
  const { status, data } = await call<{ problems: CodeProblem[] }>(`/api/tasks/${id}`, {
    method: "PUT",
    body: { code: "globalThis.x = 1" },
  });
  expect(status).toBe(400);
  expect(data.problems[0]!.kind).toBe("blocked");
  expect(store.getTask(id)!.code).toBe(tagging("safe"));
  expect((await put(id, { code: "1", state: [1, 2] })).status).toBe(400); // state must be an object
  // Empty code parses, but a task of it would do nothing.
  for (const code of ["", " \n\t"]) {
    const empty = await call<ApiError>(`/api/tasks/${id}`, { method: "PUT", body: { code } });
    expect([empty.status, empty.data.error]).toEqual([400, "The code is empty: a task needs setup code to do anything."]);
  }
  expect(store.getTask(id)!.code).toBe(tagging("safe"));
  expect(herald.tasks.has(id)).toBe(true);
});

test("a renamed running task keeps its new name through a restart and a code save", async () => {
  const id = await newTask(tagging("named"));
  expect((await put(id, { description: "renamed" })).data).toMatchObject({ applied: "renamed", running: true });
  expect((await call(`/api/tasks/${id}/restart`, { method: "POST", body: {} })).status).toBe(200);
  expect(store.getTask(id)!.description).toBe("renamed");
  expect((await put(id, { code: tagging("saved") })).data).toMatchObject({ applied: "live", rolledBack: false });
  expect(store.getTask(id)!.description).toBe("renamed");
  expect(herald.tasks.list().find((t) => t.id === id)?.description).toBe("renamed");
});

test("a dormant task is saved for the next start; an ended or unknown one can't be changed", async () => {
  store.insertTask({ id: "tdorm", description: "dormant", code: "old", commandId: null });
  store.saveTaskState("tdorm", { left: 2 });
  expect((await put("tdorm", { code: tagging("later"), state: { left: 5 } })).data).toEqual({
    applied: "saved",
    rolledBack: false,
    result: null,
    running: false,
  });
  expect(store.getTask("tdorm")).toMatchObject({ code: tagging("later"), state: JSON.stringify({ left: 5 }) });
  expect((await call("/api/tasks/tdorm/restart", { method: "POST", body: {} })).status).toBe(409);

  store.insertTask({ id: "tdone", description: "finished", code: "", commandId: null });
  store.setTaskStatus("tdone", "done");
  expect((await put("tdone", { code: "1" })).status).toBe(409);
  expect((await put("tnone", { code: "process" })).status).toBe(404); // a missing task before bad code
});

test("a dormant task can't be saved while a restore is running, but a stale record of a frozen boot doesn't stop it", async () => {
  const f = await startFixture();
  try {
    // A boot froze on a task, and Herald was restarted in safe mode: the record stays, but nothing is restoring.
    f.store.setRestoringTask("tfroze");
    setSystemTime(new Date(Date.now() - 1000)); // so it's restored first
    f.store.insertTask({ id: "tslow", description: "slow setup", code: "await ctx.gate;", commandId: null });
    setSystemTime();
    f.store.insertTask({ id: "tlate", description: "restored after it", code: "1", commandId: null });
    expect((await f.call<TaskEditResponse>("/api/tasks/tlate", { method: "PUT", body: { code: "2" } })).data.applied).toBe("saved");

    let open!: () => void;
    const gate = new Promise<void>((r) => (open = r));
    const build = f.herald.buildCtx.bind(f.herald);
    f.herald.buildCtx = async (input) => Object.assign(await build(input), { gate }); // restored tasks' ctx
    const restore = f.herald.tasks.restoreAll(); // has read both rows, and waits in tslow's setup
    expect(f.herald.tasks.restoring).toBe(true);
    const refused = await f.call("/api/tasks/tlate", { method: "PUT", body: { code: "3" } });
    expect(refused).toEqual({ status: 409, data: { error: "Herald is restoring tasks; try again in a moment." } });
    open();
    expect(await restore).toEqual({ restored: 2, failed: [] });
    expect(f.herald.tasks.restoring).toBe(false);
    expect(f.store.getTask("tlate")!.code).toBe("2");
  } finally {
    await f.stop();
  }
});

test("restart reruns the same code keeping progress; cancel stops it, once", async () => {
  const id = await newTask(`task.state.runs = (task.state.runs ?? 0) + 1; ${tagging("r")}`);
  const restarted = await call<TaskEditResponse>(`/api/tasks/${id}/restart`, { method: "POST", body: {} });
  expect(restarted.data).toMatchObject({ applied: "live", rolledBack: false, running: true });
  expect(JSON.parse(store.getTask(id)!.state)).toEqual({ runs: 2 });

  const statuses: string[] = [];
  const off = bus.on("task.status", (e) => void (e.id === id && statuses.push(e.status)));
  expect(await call(`/api/tasks/${id}/cancel`, { method: "POST", body: {} })).toEqual({ status: 200, data: { cancelled: true } });
  off();
  expect(statuses).toEqual(["cancelled"]);
  expect(store.getTask(id)!.status).toBe("cancelled");
  const again = await call<{ error: string }>(`/api/tasks/${id}/cancel`, { method: "POST", body: {} });
  expect(again).toEqual({ status: 409, data: { error: `Task ${id} has ended (cancelled), so there's nothing to cancel.` } });
  const restart = await call<{ error: string }>(`/api/tasks/${id}/restart`, { method: "POST", body: {} });
  expect(restart.data.error).toBe(`Task ${id} has ended (cancelled), so it can't be restarted: start it again from the Studio.`);
  expect((await call("/api/tasks/tnone/cancel", { method: "POST", body: {} })).status).toBe(404);
});

test("a courtier's task changed from the panel still runs its setup as that courtier", async () => {
  const seen: (string | undefined)[] = [];
  const build = herald.buildCtx.bind(herald);
  herald.buildCtx = async (input) =>
    Object.assign(await build(input), { seen: (role?: string) => seen.push(role), who: () => acting.getStore()?.role });
  try {
    const id = await newTask("1", COURTIER);
    const { data } = await put(id, { code: "ctx.seen(ctx.who()); ctx.kv.set('x', 1); ctx.db.query('SELECT * FROM kv').all();" });
    expect(seen).toEqual(["courtier"]);
    expect(store.kvGet(`${COURTIER}:x`)).toBe(1); // the courtier's own key
    expect(data).toMatchObject({ rolledBack: true, result: expect.stringContaining("Courtiers may not") }); // nor Herald's tables
  } finally {
    herald.buildCtx = build;
  }
});

test("what a courtier's setup returns is shown as the courtier when the panel saves or restarts it", async () => {
  const build = herald.buildCtx.bind(herald);
  herald.buildCtx = async (input) => Object.assign(await build(input), { who: () => acting.getStore()?.role ?? "no one" });
  try {
    const id = await newTask("1", COURTIER);
    const code = `task.on("messageCreate", () => {}); return { [Symbol.for("nodejs.util.inspect.custom")]: () => "shown as " + ctx.who() };`;
    expect((await put(id, { code })).data.result).toContain("shown as courtier");
    const restarted = await call<TaskEditResponse>(`/api/tasks/${id}/restart`, { method: "POST", body: {} });
    expect(restarted.data.result).toContain("shown as courtier");
  } finally {
    herald.buildCtx = build;
  }
});

test("the editor's types need a session and declare every key of the real ctx and task", async () => {
  expect((await fetch(`${fixture.admin.url}/api/editor/types`)).status).toBe(401);
  const res = await fetch(`${fixture.admin.url}/api/editor/types`, { headers: { cookie: fixture.cookie } });
  expect(res.headers.get("content-type")).toContain("text/plain");
  const text = await res.text();

  const ctx = await buildCtx({
    client: {} as any,
    claude: {} as any,
    store,
    monarchId: MONARCH,
    tasks: herald.tasks,
    personas: herald.personas,
    statuses: herald.statuses,
    requester: herald.monarch(),
    guild: null,
    channel: null,
  });
  const row = { id: "tkeys", description: "d", state: "{}" } as any;
  const handle = new TaskRun(row, new EventEmitter(), new TaskBus((fn) => fn()), {
    guard:
      (fn) =>
      async (_chain, ...a) =>
        void (await fn(...a)),
    ignore: () => false,
    heraldPost: () => {},
    timerChain: () => START,
    claim() {},
    save() {},
    done() {},
  }).handle;
  const declared = (key: string) => new RegExp(`^\\s+(readonly\\s+)?${key}\\??[(:<]`, "m").test(text);
  expect(Object.keys(ctx).filter((k) => !declared(k))).toEqual([]);
  expect(Object.keys(handle).filter((k) => !declared(k))).toEqual([]);
});

test("the editor's types are valid TypeScript on their own", () => {
  const tsc = Bun.spawnSync([
    resolve(import.meta.dir, "../../node_modules/.bin/tsc"),
    "--ignoreConfig",
    "--noEmit",
    "--strict",
    "--types",
    "",
    "--lib",
    "esnext",
    TYPES_FILE,
  ]);
  expect(tsc.stdout.toString()).toBe("");
  expect(tsc.exitCode).toBe(0);
});
