import { expect, test } from "bun:test";
import type { TaskPulse, TaskSummary } from "$api";
import { doings, every, liveCounts, liveOrder, shares, trigger } from "./tasks.ts";

const pulse = (p: Partial<TaskPulse> = {}): TaskPulse => ({ commands: [], events: [], every: [], nextRunAt: null, recentRuns: [], emits: [], exposes: [], hearsHerald: false, ...p });

test("a timer's period reads in the largest unit it's a whole number of", () => {
	expect(every(86_400_000)).toBe("every day");
	expect(every(3_600_000)).toBe("every hour");
	expect(every(7_200_000)).toBe("every 2 hours");
	expect(every(1_800_000)).toBe("every 30 min");
	expect(every(5_400_000)).toBe("every 90 min");
	expect(every(60_000)).toBe("every minute");
	expect(every(90_000)).toBe("every 90 s");
	expect(every(1500)).toBe("every 2 s"); // Herald's timers are whole seconds at the least
});

test("a task's trigger says the commands it claims, what it listens to and its timers", () => {
	expect(trigger(null)).toBeNull();
	expect(trigger(pulse())).toBeNull();
	expect(trigger(pulse({ events: ["messageCreate"] }))).toBe("listener · messageCreate");
	expect(trigger(pulse({ events: ["messageCreate", "guildMemberAdd"], hearsHerald: true }))).toBe(
		"listener · messageCreate (Herald's too), guildMemberAdd",
	);
	expect(trigger(pulse({ every: [1_800_000], nextRunAt: 1 }))).toBe("timer · every 30 min");
	expect(trigger(pulse({ nextRunAt: 1 }))).toBe("timer · once");
	expect(trigger(pulse({ events: ["guildMemberAdd", "messageCreate"], every: [86_400_000] }))).toBe(
		"listener · guildMemberAdd, messageCreate · timer · every day",
	);
	// The commands it claims come first, each quoted, as a phrase may hold spaces.
	expect(trigger(pulse({ commands: ["quote"] }))).toBe('command · "quote"');
	expect(trigger(pulse({ commands: ["quote", "quote add"], events: ["messageCreate"] }))).toBe(
		'command · "quote", "quote add" · listener · messageCreate',
	);
});

test("a task's card says what sets it off, the task events it sends and the state it exposes", () => {
	expect(shares(null)).toBeNull();
	expect(shares(pulse())).toBeNull();
	expect(shares(pulse({ emits: ["task:pet.died", "task:pet.born"] }))).toBe("emits · task:pet.died, task:pet.born");
	expect(shares(pulse({ emits: ["task:pet.died"], exposes: ["hunger", "name"] }))).toBe("emits · task:pet.died · exposes · hunger, name");
	expect(doings(pulse({ events: ["messageCreate"], exposes: ["hunger"] }))).toBe("listener · messageCreate · exposes · hunger");
	expect(doings(pulse())).toBeNull();
	expect(doings(pulse({ events: ["task:pet.fed"], emits: ["task:pet.died"] }))).toBe("listener · task:pet.fed · emits · task:pet.died");
	expect(doings(pulse({ emits: ["task:pet.died"] }))).toBe("emits · task:pet.died");
});

const task = (id: string, t: Partial<TaskSummary>) => ({ id, status: "active", running: true, failures: 0, last_run_at: null, ...t }) as TaskSummary;

test("live tasks come failing first, then dormant, then running, the latest to run first", () => {
	const tasks = [
		task("old", { last_run_at: 1 }),
		task("asleep", { running: false, failures: null }),
		task("new", { last_run_at: 5 }),
		task("broken", { failures: 2 }),
	];
	expect(liveOrder(tasks).map((t) => t.id)).toEqual(["broken", "asleep", "new", "old"]);
	expect(liveCounts(tasks)).toEqual({ failing: 1, dormant: 1, running: 2 });
	expect(liveCounts([task("ended", { status: "done", running: false })])).toEqual({ failing: 0, dormant: 0, running: 0 });
});
