import { expect, test } from "bun:test";
import { AutosaveQueue, type SaveStatus } from "./autosave.ts";

type Fields = { title: string; draft: string };

/** A queue whose saves are recorded (and fail while `failing`), with every status it reports. */
function queue(saved: Partial<Fields> = { title: "", draft: "" }, delay = 60_000) {
	const saves: Partial<Fields>[] = [];
	const statuses: SaveStatus[] = [];
	const state = { failing: false, slow: 0 };
	const q = new AutosaveQueue<Fields>({
		saved,
		delay,
		onStatus: (status) => statuses.push(status),
		save: async (changes) => {
			await Bun.sleep(state.slow);
			if (state.failing) throw new Error("database is locked");
			saves.push(changes);
		},
	});
	return { q, saves, statuses, state };
}

test("only values that differ from what's saved are sent, merged into one save", async () => {
	const { q, saves, statuses } = queue({ title: "Bell", draft: "a" });
	q.change({ title: "Bell", draft: "a" });
	expect(statuses).toEqual([]); // nothing changed, so nothing waits
	q.change({ draft: "ab" });
	q.change({ draft: "abc", title: "Bell" });
	await q.flush();
	expect(saves).toEqual([{ draft: "abc" }]);
	q.change({ draft: "abc" }); // what was just saved
	await q.flush();
	expect(saves).toHaveLength(1);
	expect(statuses).toEqual(["waiting", "waiting", "saving", "saved"]);
});

test("saves wait for typing to pause, then go by themselves", async () => {
	const { q, saves } = queue(undefined, 20);
	q.change({ draft: "a" });
	await Bun.sleep(10);
	q.change({ draft: "ab" }); // typing on restarts the wait
	await Bun.sleep(15);
	expect(saves).toEqual([]);
	await Bun.sleep(30);
	expect(saves).toEqual([{ draft: "ab" }]);
});

test("saves go one at a time, in order: changes made during one are the next", async () => {
	const { q, saves, state } = queue();
	state.slow = 20;
	q.change({ draft: "1" });
	const first = q.flush();
	await Bun.sleep(5); // the first save is under way
	q.change({ title: "T", draft: "12" });
	const second = q.flush();
	await Promise.all([first, second]);
	expect(saves).toEqual([{ draft: "1" }, { title: "T", draft: "12" }]);
});

test("a failed save keeps its changes, merged under newer ones, for the next try", async () => {
	const { q, saves, statuses, state } = queue();
	state.failing = true;
	q.change({ title: "T", draft: "old" });
	await q.flush();
	expect(statuses.at(-1)).toBe("failed");
	q.change({ draft: "new" });
	state.failing = false;
	await q.flush();
	expect(saves).toEqual([{ title: "T", draft: "new" }]);
	expect(statuses.at(-1)).toBe("saved");
});

test("cancelling forgets what waits; flushing with nothing waiting saves nothing", async () => {
	const { q, saves, statuses } = queue(undefined, 10);
	q.change({ draft: "doomed" });
	q.cancel();
	await Bun.sleep(30);
	await q.flush();
	expect(saves).toEqual([]);
	expect(statuses).toEqual(["waiting", "idle"]);
});

test("a save says whether the page is going away", async () => {
	const seen: boolean[] = [];
	const q = new AutosaveQueue<Fields>({ save: async (_, how) => void seen.push(how.unloading) });
	q.change({ draft: "a" });
	await q.flush();
	q.change({ draft: "b" });
	await q.flush(true);
	expect(seen).toEqual([false, true]);
});

test("values saved elsewhere aren't sent again, and stop waiting if they were", async () => {
	const { q, saves } = queue({ title: "", draft: "a" });
	q.change({ draft: "b", title: "T" });
	q.markSaved({ draft: "b" }); // Herald stored it itself
	await q.flush();
	expect(saves).toEqual([{ title: "T" }]);
	q.change({ draft: "b" });
	await q.flush();
	expect(saves).toHaveLength(1);
});
