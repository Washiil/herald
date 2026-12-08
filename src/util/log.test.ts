import { afterEach, expect, spyOn, test } from "bun:test";
import { bus } from "./events.ts";
import { logger, setLogLevel } from "./log.ts";

afterEach(() => setLogLevel("info"));

test("lines are tagged with level and scope, and levels below the threshold are dropped", () => {
  const out = spyOn(console, "log").mockImplementation(() => {});
  const debug = spyOn(console, "debug").mockImplementation(() => {});
  const err = spyOn(console, "error").mockImplementation(() => {});
  const log = logger("cmd 7");
  log.info("ran", 42);
  log.debug("hidden");
  log.error("boom");
  setLogLevel("debug");
  log.debug("shown");
  expect(out.mock.calls[0]![0]).toMatch(/^\d{4}-\d\d-\d\dT.* INFO \[cmd 7\] ran$/);
  expect(out.mock.calls[0]![1]).toBe(42);
  expect(err.mock.calls[0]![0]).toEndWith("ERROR [cmd 7] boom");
  expect(debug.mock.calls.map((c) => String(c[0]).split(" ").slice(1).join(" "))).toEqual(["DEBUG [cmd 7] shown"]);
  for (const s of [out, debug, err]) s.mockRestore();
});

test("logged lines are announced on the event bus, details and all; hidden ones aren't", () => {
  const warn = spyOn(console, "warn").mockImplementation(() => {});
  const lines: unknown[] = [];
  const off = bus.on("log", (e) => void lines.push(e));
  logger("task t1").warn("slow", { ms: 12 });
  logger().debug("hidden");
  off();
  expect(lines).toEqual([{ level: "warn", scope: "task t1", text: "slow { ms: 12 }", at: expect.any(Number) }]);
  warn.mockRestore();
});
