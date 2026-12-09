import { expect, test } from "bun:test";
import { ndjson } from "./registry.ts";

const lines = async (res: Response) =>
  (await res.text())
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line));

test("a streamed answer is one JSON event a line, with pings while the work is quiet, and ends when the work does", async () => {
  const res = ndjson(
    new Request("http://herald/stream"),
    async (emit) => {
      emit({ type: "start" });
      await Bun.sleep(55);
      emit({ type: "done" });
    },
    { ping: { type: "ping" }, pingMs: 10 },
  );
  expect(res.headers.get("content-type")).toBe("application/x-ndjson");
  const events = await lines(res);
  expect(events[0]).toEqual({ type: "start" });
  expect(events.at(-1)).toEqual({ type: "done" });
  expect(events.filter((e) => e.type === "ping").length).toBeGreaterThanOrEqual(3);
});

test("stopping it from the server aborts the work, and the answer still ends", async () => {
  const stop = new AbortController();
  let aborted = false;
  const res = ndjson(
    new Request("http://herald/stream"),
    async (emit, signal) => {
      emit({ type: "start" });
      await new Promise((resolve) => signal.addEventListener("abort", resolve));
      aborted = true;
      emit({ type: "too late" });
    },
    { stop: stop.signal },
  );
  setTimeout(() => stop.abort(), 20);
  expect(await lines(res)).toEqual([{ type: "start" }]);
  expect(aborted).toBe(true);
});
