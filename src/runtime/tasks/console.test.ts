import { expect, test } from "bun:test";
import { bus } from "../../util/events.ts";
import { LINES_PER_MINUTE, TaskConsole } from "./console.ts";

/** The log lines `fn` writes. */
function logged(fn: () => void): string[] {
  const lines: string[] = [];
  const off = bus.on("log", (e) => void lines.push(e.text));
  try {
    fn();
  } finally {
    off();
  }
  return lines;
}

test("a task logs at most sixty lines a minute, says once that it dropped the rest, and has its budget back the next minute", () => {
  let now = 1_000_000;
  const out = new TaskConsole("tticks", () => now);
  const tick = (i: number) => {
    out.newRun(); // each timer call is a run of its own
    out.write("log", `tick ${i}`);
    now += 250;
  };

  const first = logged(() => {
    for (let i = 0; i < 200; i++) tick(i); // 200 in 50 seconds
  });
  expect(first).toHaveLength(LINES_PER_MINUTE + 1);
  expect(first.at(-2)).toBe("tick 59");
  expect(first.at(-1)).toBe("(console lines dropped: over 60 a minute)");

  now += 10_000; // past the minute
  expect(logged(() => tick(200))).toEqual(["tick 200"]);
});

test("a run's own cap and the minute's both hold, and the run's note comes out of the minute's budget", () => {
  let now = 0;
  const out = new TaskConsole("tchatty", () => now);
  const lines = logged(() => {
    for (let run = 0; run < 5; run++) {
      out.newRun();
      for (let i = 0; i < 30; i++) out.write("log", `run ${run} line ${i}`);
      now += 1000;
    }
  });
  // Run 0: 20 lines and its note; run 1: 20 and a note; run 2: 18 lines, then the minute's note. Nothing after.
  expect(lines).toHaveLength(LINES_PER_MINUTE + 1);
  expect(lines.filter((l) => l === "(more console lines dropped from this run)")).toHaveLength(2);
  expect(lines.at(-1)).toBe("(console lines dropped: over 60 a minute)");
});
