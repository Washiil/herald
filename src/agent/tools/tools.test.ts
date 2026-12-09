import { expect, test } from "bun:test";
import { EventEmitter } from "node:events";
import type { Requester } from "../../court/index.ts";
import { openDb, Store } from "../../db/index.ts";
import { TaskManager } from "../../runtime/tasks/index.ts";
import type { AgentDeps } from "../types.ts";
import { buildTools } from "./index.ts";

const MONARCH: Requester = { id: "m", role: "monarch", name: "Queen" };
const COLDEN: Requester = { id: "c1", role: "courtier", name: "Colden" };
const NO_CTX = {} as AgentDeps["ctx"];

function setup() {
  const store = new Store(openDb(":memory:"));
  const client = new EventEmitter();
  const tasks = new TaskManager<AgentDeps["ctx"]>({
    client,
    store,
    botId: () => "bot",
    taskCtx: async (_row, from) => from ?? NO_CTX,
  });
  const deps = (requester: Requester): AgentDeps => ({
    ctx: NO_CTX,
    requester,
    store,
    tasks,
    commandId: store.insertCommand({ channelId: "c", text: "decree", userId: requester.id }),
  });
  /** Calls a tool by name as `requester`. */
  const call = (requester: Requester, name: string, input: object) => {
    const tool = buildTools(deps(requester)).find((t) => t.name === name);
    if (!tool) throw new Error(`${name} isn't offered to ${requester.role}`);
    return tool.run(input as never) as Promise<string>;
  };
  return { store, client, tasks, call, deps };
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
    "save_order",
    "delete_order",
    "report",
  ]);
  expect(names(MONARCH)).toEqual(
    expect.arrayContaining(["read_task", "update_task", "manage_court", "save_order", "delete_order", "read_decree_code", "report"]),
  );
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

test("a courtier may read and update only their own tasks", async () => {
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
  expect(await call(COLDEN, "read_task", { id: theirs.id })).toBe(refusal);
  expect(await call(COLDEN, "update_task", { id: theirs.id, code: "" })).toBe(refusal);
  expect(await call(COLDEN, "cancel_task", { id: theirs.id })).toBe(refusal);
  expect(store.getTask(theirs.id)!.code).toBe(`task.on("messageCreate", () => {});`);

  expect(await call(COLDEN, "update_task", { id: mine.id, code: `task.on("messageCreate", () => {}); // v2` })).toStartWith(
    `Task ${mine.id} updated`,
  );
  expect(store.getTask(mine.id)!.owner_id).toBe("c1");
});

test("a courtier may save orders and change or delete only their own; the monarch may change any and then owns it", async () => {
  const { store, call } = setup();
  const save = (r: Requester, name: string, code = "await ctx.message.reply('hi');") =>
    call(r, "save_order", { name, description: "d", code });

  expect(await save(COLDEN, "joke")).toBe('Order "joke" saved. Cast it with "@herald joke".');
  expect(store.getOrder("joke")!.owner_id).toBe("c1");
  expect(await save(COLDEN, "joke")).toStartWith('Order "joke" replaced.');
  expect(await save(MONARCH, "rollcall")).toStartWith('Order "rollcall" saved.');
  expect(await save(COLDEN, "rollcall")).toBe(
    "Not saved: Order `rollcall` belongs to the monarch; a courtier may only change or delete their own orders.",
  );
  expect(await call(COLDEN, "delete_order", { name: "rollcall" })).toStartWith("Order `rollcall` belongs to the monarch");

  expect(await save(MONARCH, "joke")).toStartWith('Order "joke" replaced.');
  expect(store.getOrder("joke")!.owner_id).toBeNull();
  expect(await call(COLDEN, "delete_order", { name: "joke" })).toStartWith("Order `joke` belongs to the monarch");
  expect(await call(MONARCH, "delete_order", { name: "Joke" })).toBe("Order `joke` forgotten.");
  expect(await call(MONARCH, "delete_order", { name: "joke" })).toBe("No order called `joke`.");
});
