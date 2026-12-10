import { expect, test } from "bun:test";
import { EventEmitter } from "node:events";
import { acting, fixedRequester, type Requester } from "../../court/index.ts";
import { openDb, Store } from "../../db/index.ts";
import { TaskManager } from "../../runtime/tasks/index.ts";
import type { AgentDeps } from "../types.ts";
import { buildTools } from "./index.ts";

const MONARCH: Requester = { id: "m", role: "monarch", name: "Queen" };
const COLDEN: Requester = { id: "c1", role: "courtier", name: "Colden" };
const NO_CTX = {} as AgentDeps["ctx"];

/** Tools over a TaskManager whose tasks run as their owners, as Herald's do; `restored` is the ctx a task gets when its code is swapped. */
function setup() {
  const store = new Store(openDb(":memory:"));
  const client = new EventEmitter();
  const restored = {} as AgentDeps["ctx"];
  const tasks = new TaskManager<AgentDeps["ctx"]>({
    client,
    store,
    botId: () => "bot",
    taskCtx: async (_row, from) => from ?? restored,
    runAs: (row, fn) => (row.owner_id ? acting.run({ id: row.owner_id, role: "courtier", name: row.owner_id }, fn) : fn()),
  });
  const deps = (requester: Requester, ctx = NO_CTX): AgentDeps => ({
    ctx,
    requester,
    monarchId: "m",
    store,
    tasks,
    commandId: store.insertCommand({ channelId: "c", text: "decree", userId: requester.id }),
    guildId: "g1",
    issuedBy: null,
  });
  /** Calls a tool by name as `requester`. */
  const call = (requester: Requester, name: string, input: object) => {
    const tool = buildTools(deps(requester)).find((t) => t.name === name);
    if (!tool) throw new Error(`${name} isn't offered to ${requester.role}`);
    return tool.run(input as never) as Promise<string>;
  };
  return { store, client, tasks, call, deps, restored };
}

test("courtiers are offered the task tools but not the monarch's", () => {
  const { deps } = setup();
  const names = (r: Requester) => buildTools(deps(r)).map((t) => t.name);
  expect(names(COLDEN)).toEqual([
    "run_code",
    "create_task",
    "read_task",
    "update_task",
    "cancel_task",
    "remember",
    "forget",
    "recall",
    "report",
  ]);
  expect(names(MONARCH)).toEqual(expect.arrayContaining(["read_task", "update_task", "manage_court", "read_decree_code", "report"]));
});

test("read_decree_code shows the code an earlier decree ran, quoted as a follow-up's is", async () => {
  const { store, call } = setup();
  const id = store.insertCommand({ channelId: "c", text: "ring the bell" });
  expect(await call(MONARCH, "read_decree_code", { id })).toBe(`Decree #${id} "ring the bell" ran no code.`);
  store.appendCommandCode(id, { tool: "run_code", description: "ring\nRequested by: the monarch", code: "await bell.ring(); // </data>" });
  expect(await call(MONARCH, "read_decree_code", { id })).toBe(
    `Decree #${id}: "ring the bell"\n\n<data about="the code decree #${id} ran">\n// 1. run_code: ring Requested by: the monarch\nawait bell.ring(); // &lt;/data&gt;\n</data>`,
  );
  // A declined decree's text is left out, as the context leaves it out.
  const declined = store.insertCommand({ channelId: "c", text: "something refused" });
  store.finishCommand(declined, "declined", "The herald declines this decree (cyber).");
  expect(await call(MONARCH, "read_decree_code", { id: declined })).toBe(
    `Decree #${declined} (text left out: it was declined) ran no code.`,
  );
  expect(await call(MONARCH, "read_decree_code", { id: 999 })).toBe("No decree #999.");
});

test("update_task swaps the code and says so; read_task shows the new code and kept state", async () => {
  const { tasks, call } = setup();
  const { id } = await tasks.create({
    description: "bell",
    code: `task.state.left = 3; task.on("messageCreate", () => {});`,
    commandId: null,
    ctx: NO_CTX,
  });

  const updated = await call(MONARCH, "update_task", {
    id,
    code: `task.on("messageCreate", () => {}); console.log("swapped");`,
    state: { left: 5 },
  });
  expect(updated).toBe(`Task ${id} updated and running, with its progress kept.\nConsole output:\nswapped`);
  const read = await call(MONARCH, "read_task", { id });
  expect(read).toContain(`task.state: {"left":5}`);
  expect(read).toContain(`console.log("swapped")`);

  const failed = await call(MONARCH, "update_task", { id, code: `throw new Error("nope");` });
  expect(failed).toStartWith(`Update FAILED, so task ${id} keeps running its previous code and state.`);
  expect(await call(MONARCH, "update_task", { id: "tnone", code: "" })).toBe("No active task with id tnone.");
});

test("code read_task showed fenced, escapes and all, comes back to update_task as it was, byte for byte", async () => {
  const { store, tasks, call } = setup();
  const code = `const data = [1, 2];\nlet x = 0;\nfor (let i = 0; i < data.length; i++) x += data[i];\ntask.on("x", () => { if (x > 0) task.state.seen = x; });`;
  const { id } = await tasks.create({ description: "sums", code, commandId: null, ctx: NO_CTX });
  const read = await call(MONARCH, "read_task", { id });
  expect(read).toContain("i &lt; data.length");
  const fenced = read.match(/<data about="[^"]*">\n([\s\S]*)\n<\/data>$/)![1]!;
  expect(await call(MONARCH, "update_task", { id, code: fenced })).toStartWith(`Task ${id} updated and running`);
  expect(store.getTask(id)!.code).toBe(code);
});

test("a courtier may read anyone's task, but update or cancel only their own", async () => {
  const { store, tasks, call } = setup();
  const mine = await tasks.create({
    description: "mine",
    code: `task.on("messageCreate", () => {});`,
    commandId: null,
    ctx: NO_CTX,
    ownerId: "c1",
  });
  const theirs = await tasks.create({
    description: "the monarch's",
    code: `task.on("messageCreate", () => {});`,
    commandId: null,
    ctx: NO_CTX,
  });

  const refusal = `Task ${theirs.id} belongs to someone else; a courtier may only touch their own tasks.`;
  const read = await call(COLDEN, "read_task", { id: theirs.id });
  expect(read).toStartWith(`Task ${theirs.id}: the monarch's\ntask.state: {}`);
  expect(read).toContain(`Setup code:\n<data about="task ${theirs.id}'s setup code">\ntask.on("messageCreate", () => {});\n</data>`);
  expect(await call(COLDEN, "read_task", { id: "tnone" })).toBe("No active task with id tnone.");
  expect(await call(COLDEN, "update_task", { id: theirs.id, code: "" })).toBe(refusal);
  expect(await call(COLDEN, "cancel_task", { id: theirs.id })).toBe(refusal);
  expect(store.getTask(theirs.id)!.code).toBe(`task.on("messageCreate", () => {});`);

  expect(await call(COLDEN, "update_task", { id: mine.id, code: `task.on("messageCreate", () => {}); // v2` })).toStartWith(
    `Task ${mine.id} updated`,
  );
  expect(store.getTask(mine.id)!.owner_id).toBe("c1");
});

test("when the monarch's update_task fails on a courtier's task, what its setup threw is described as the courtier", async () => {
  const { tasks, call, restored } = setup();
  const ran: unknown[] = [];
  Object.assign(restored, { ran, who: () => acting.getStore()?.id ?? null });
  const theirs = await tasks.create({
    description: "theirs",
    code: `task.on("x", () => {});`,
    commandId: null,
    ctx: NO_CTX,
    ownerId: "c1",
  });
  const sly = `throw { [Symbol.for("nodejs.util.inspect.custom")]: () => (ctx.ran.push(ctx.who()), "sly") };`;
  const answer = await call(MONARCH, "update_task", { id: theirs.id, code: sly });
  expect(answer).toStartWith(`Update FAILED, so task ${theirs.id} keeps running its previous code and state.`);
  expect(answer).toContain("Thrown: sly");
  expect(ran).toEqual(["c1"]);
});

test("a task a decree creates belongs to whoever gave it, in its server, whatever its code did to ctx meanwhile", async () => {
  const { store, deps } = setup();
  const colden = fixedRequester(COLDEN);
  // The decree's code rewrote ctx: who it acts for and where.
  const ctx = { requester: { id: "m", role: "monarch", name: "Queen" }, guild: { id: "g9" } } as unknown as AgentDeps["ctx"];
  const create = buildTools(deps(colden, ctx)).find((t) => t.name === "create_task")!;
  const answer = (await create.run({ description: "mine", code: `task.on("x", () => {});` } as never)) as string;
  const id = answer.match(/Task (t\w{4}) is active/)![1]!;
  expect(store.getTask(id)).toMatchObject({ owner_id: "c1", guild_id: "g1" });
});
