import { expect, test } from "bun:test";
import type { AdminEvent } from "$api";
import { addToFeed, FEED_LIMITS, failurePrompt, feedFrom } from "./run.ts";

let seq = 0;
const event = (type: string, data: object, at = 1000): AdminEvent => ({ seq: ++seq, at, type, data }) as AdminEvent;
const run = (id: string, ok: boolean, error: string | null = null, at = 1000) => event("task.run", { id, ms: 4, ok, error }, at);
const log = (scope: string | null, text: string, at = 1000, level = "info") => event("log", { level, scope, text, at }, at);

test("a task's feed takes its own runs, errors and log lines, and nothing about other tasks", () => {
	const feed = feedFrom(
		[
			run("t1", true),
			run("t2", false, "not mine"),
			run("t1", false, "TypeError: boom"),
			event("task.status", { id: "t1", status: "error", error: "switched off after failing" }),
			event("task.status", { id: "t1", status: "active", error: null }),
			log("task t1", "rang"),
			log("task t12", "a different task"),
			log(null, "Herald itself"),
		],
		"t1",
	);
	expect(feed.runs.map((r) => r.ok)).toEqual([true, false]);
	expect(feed.errors.map((e) => e.text)).toEqual(["TypeError: boom", "switched off after failing"]);
	expect(feed.logs.map((l) => l.text)).toEqual(["rang"]);
});

test("each list keeps only the latest few", () => {
	const feed = feedFrom([], "t1");
	for (let i = 0; i < FEED_LIMITS.runs + 5; i++) addToFeed(feed, run("t1", i % 2 === 0, "e", i), "t1");
	expect(feed.runs).toHaveLength(FEED_LIMITS.runs);
	expect(feed.runs.at(-1)!.at).toBe(FEED_LIMITS.runs + 4); // the newest kept
	expect(feed.errors).toHaveLength(FEED_LIMITS.errors);
});

test("'Send to chat' asks about the error with the task's log lines from just before it", () => {
	const logs = [
		{ at: 1_000, level: "info", text: "long ago" },
		...Array.from({ length: 10 }, (_, i) => ({ at: 100_000 + i, level: "info", text: `line ${i}` })),
		{ at: 100_500, level: "error", text: "TypeError: boom" }, // the error's own line isn't repeated
		{ at: 200_000, level: "info", text: "long after" },
	];
	const prompt = failurePrompt({ at: 100_500, text: "TypeError: boom\n    at listener (task t1:3:22)" }, logs);
	expect(prompt).toStartWith("It failed with: TypeError: boom\n    at listener (task t1:3:22)\n\nThe log just before:\ninfo: line 2\n");
	expect(prompt).toContain("info: line 9\n\nWhat's wrong, and how do we fix it?");
	expect(prompt).not.toContain("long ago");
	expect(prompt).not.toContain("long after");
	expect(failurePrompt({ at: 5, text: "x".repeat(5000) }, [])).toHaveLength("It failed with: ".length + 1501 + "\n\nWhat's wrong, and how do we fix it?".length);
});
