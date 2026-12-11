/** How a live task reads on its card: what sets it off, and the order cards come in. Pure, so `bun test` can check it. */
import type { TaskPulse, TaskSummary } from "$api";
import { type TaskState, taskState } from "./badges.ts";

/** The states a task can be in while it's active: the ones that get a card. */
export const LIVE_STATES = ["failing", "dormant", "running"] as const satisfies readonly TaskState[];
export type LiveState = (typeof LIVE_STATES)[number];

/** What a list of live tasks says when it's empty. */
export const NO_LIVE_TASKS = "No task is running. A decree that keeps going (a listener or a timer) shows up here.";

export const isLive = (state: TaskState): state is LiveState => (LIVE_STATES as readonly TaskState[]).includes(state);

/** Units for a timer's period, largest first: what one of it is called, and how a count of them reads. */
const UNITS: [ms: number, one: string, many: string][] = [
	[86_400_000, "day", "days"],
	[3_600_000, "hour", "hours"],
	[60_000, "minute", "min"],
	[1000, "second", "s"],
];

/** A repeating timer's period, in the largest unit it's a whole number of: "every day", "every 30 min", "every 90 s". */
export function every(ms: number): string {
	const [size, one, many] = UNITS.find(([size]) => ms % size === 0) ?? UNITS.at(-1)!;
	const n = Math.round(ms / size);
	return n === 1 ? `every ${one}` : `every ${n} ${many}`;
}

/**
 * What sets a running task off, in a few words: 'command · "quote", "quote add"' for the commands it claims,
 * "listener · messageCreate" ("messageCreate (Herald's too)" if it hears Herald's own posts), "timer · every 30 min", all
 * joined, or "timer · once" for one-off timers alone. Null if it waits on nothing it says (or isn't running).
 */
export function trigger(pulse: TaskPulse | null): string | null {
	if (!pulse) return null;
	const parts: string[] = [];
	if (pulse.commands.length) parts.push(`command · ${pulse.commands.map((c) => `"${c}"`).join(", ")}`);
	const events = pulse.events.map((e) => (e === "messageCreate" && pulse.hearsHerald ? "messageCreate (Herald's too)" : e));
	if (events.length) parts.push(`listener · ${events.join(", ")}`);
	if (pulse.every.length) parts.push(`timer · ${pulse.every.map(every).join(", ")}`);
	else if (pulse.nextRunAt !== null) parts.push("timer · once");
	return parts.length ? parts.join(" · ") : null;
}

/**
 * What a running task shares with other tasks, in a few words: the task events it has sent lately and the state keys it
 * exposes ("emits · task:pet.died · exposes · hunger, name"). Null if neither.
 */
export function shares(pulse: TaskPulse | null): string | null {
	if (!pulse) return null;
	const parts = [pulse.emits.length && `emits · ${pulse.emits.join(", ")}`, pulse.exposes.length && `exposes · ${pulse.exposes.join(", ")}`];
	return parts.filter(Boolean).join(" · ") || null;
}

/** What a running task's card says it does: what sets it off and what it shares, joined. Null if neither. */
export function doings(pulse: TaskPulse | null): string | null {
	return [trigger(pulse), shares(pulse)].filter(Boolean).join(" · ") || null;
}

/** Live tasks in the order their cards show: failing first, then dormant, then running; the latest to run first within each. */
export function liveOrder(tasks: TaskSummary[]): TaskSummary[] {
	const rank = (t: TaskSummary) => LIVE_STATES.indexOf(taskState(t) as LiveState);
	return tasks.toSorted((a, b) => rank(a) - rank(b) || (b.last_run_at ?? 0) - (a.last_run_at ?? 0));
}

/** How many live tasks are in each state. */
export function liveCounts(tasks: TaskSummary[]): Record<LiveState, number> {
	const counts = { failing: 0, dormant: 0, running: 0 };
	for (const t of tasks) {
		const state = taskState(t);
		if (isLive(state)) counts[state]++;
	}
	return counts;
}
