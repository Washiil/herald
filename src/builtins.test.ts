import { expect, test } from "bun:test";
import { EventEmitter } from "node:events";
import { handleBuiltin } from "./builtins.ts";
import { openDb, Store } from "./db.ts";
import { TaskManager } from "./tasks.ts";

function setup() {
  const store = new Store(openDb(":memory:"));
  const tasks = new TaskManager({ client: new EventEmitter(), store, botId: () => "bot", restoreCtx: async () => ({}) });
  return { store, tasks };
}

test("natural-language decrees are not treated as built-ins", () => {
  const { store, tasks } = setup();
  expect(handleBuiltin("stop reacting to Z's messages", store, tasks)).toBeNull();
  expect(handleBuiltin("kick Z", store, tasks)).toBeNull();
  expect(handleBuiltin("show me the code of conduct", store, tasks)).toBeNull();
});

test("tasks and stop", async () => {
  const { store, tasks } = setup();
  expect(handleBuiltin("tasks", store, tasks)!.text).toContain("No tasks");
  const { id } = await tasks.create({ description: "bell", code: `task.on("messageCreate", () => {})`, commandId: null, ctx: {} });
  expect(handleBuiltin("TASKS", store, tasks)!.text).toContain(id);
  expect(handleBuiltin(`stop ${id}`, store, tasks)!.text).toContain("cancelled");
  await tasks.create({ description: "a", code: `task.on("x", () => {})`, commandId: null, ctx: {} });
  expect(handleBuiltin("stop all", store, tasks)!.text).toBe("Cancelled 1 task(s).");
});

test("code shows the latest command that ran code; history lists commands", () => {
  const { store, tasks } = setup();
  const id = store.insertCommand("c", "kick Z");
  store.appendCommandCode(id, { tool: "run_code", description: "kick", code: "await z.kick()" });
  store.finishCommand(id, "ok", "done");
  store.insertCommand("c", "hello");
  expect(handleBuiltin("code", store, tasks)!.text).toContain("await z.kick()");
  expect(handleBuiltin(`code #${id + 1}`, store, tasks)!.text).toContain("ran no code");
  const long = store.insertCommand("c", "big");
  store.appendCommandCode(long, { tool: "run_code", description: "big", code: "x".repeat(3000) });
  expect(handleBuiltin(`code ${long}`, store, tasks)!.file?.name).toBe(`command-${long}.js`);
  expect(handleBuiltin("history", store, tasks)!.text).toContain("kick Z");
});

test("help has aliases and explains DMs", () => {
  const { store, tasks } = setup();
  for (const alias of ["help", "HELP", "commands", "?"]) expect(handleBuiltin(alias, store, tasks)!.text).toContain("Built-in commands");
  expect(handleBuiltin("help", store, tasks)!.text).toContain("no @ needed");
  expect(handleBuiltin("help me rename everyone", store, tasks)).toBeNull();
});
