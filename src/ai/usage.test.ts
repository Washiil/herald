import { expect, test } from "bun:test";
import { openDb, Store } from "../db/index.ts";
import { bus } from "../util/events.ts";
import { usageRecorder } from "./usage.ts";

test("recorded usage is announced on the event bus", () => {
  const store = new Store(openDb(":memory:"));
  const seen: unknown[] = [];
  const off = bus.on("usage", (e) => void seen.push(e));
  const recorded = usageRecorder(store, "ai", { taskId: "t1" })("claude-opus-5-5", {
    input_tokens: 3,
    output_tokens: 2,
    cache_read_input_tokens: 1,
    cache_creation_input_tokens: 0,
  });
  off();
  expect(seen).toEqual([recorded]);
  expect(recorded).toMatchObject({ source: "ai", taskId: "t1", inputTokens: 3, outputTokens: 2, cacheReadTokens: 1 });
  expect(store.usageSince(0).calls).toBe(1);
});
