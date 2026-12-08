import { expect, test } from "bun:test";
import { batch } from "./batch.ts";

test("a burst is flushed once, as a set, after the window; the next burst starts a new window", async () => {
	const flushed: string[][] = [];
	const topics = batch<string>(20, (items) => flushed.push([...items].sort()));
	for (let i = 0; i < 500; i++) topics.add(["overview", i % 2 ? "decrees" : "inbox"]);
	topics.add([]);
	expect(flushed).toEqual([]);
	await Bun.sleep(40);
	expect(flushed).toEqual([["decrees", "inbox", "overview"]]);

	topics.add(["tasks"]);
	await Bun.sleep(40);
	expect(flushed).toEqual([["decrees", "inbox", "overview"], ["tasks"]]);
});

test("nothing added means nothing flushed, and a cancelled batch is dropped", async () => {
	const flushed: unknown[] = [];
	const topics = batch<string>(10, (items) => flushed.push(items));
	topics.add([]);
	topics.add(["users"]);
	topics.cancel();
	await Bun.sleep(30);
	expect(flushed).toEqual([]);
});
