/** How every status reads as a badge, in one place: task and decree statuses, what a message was handled as, and roles. */
import type { Component } from "svelte";
import Crown from "@lucide/svelte/icons/crown";
import Shield from "@lucide/svelte/icons/shield";
import type { CommandStatus, HandledAs, Role, TaskStatus, WorkerStatus } from "$api";
import type { Tone } from "./tones.ts";

type Look = { tone: Tone; label: string; icon?: Component };

export const BADGES = {
	task: {
		active: { tone: "success", label: "Active" },
		done: { tone: "info", label: "Done" },
		cancelled: { tone: "neutral", label: "Cancelled" },
		error: { tone: "halted", label: "Error" },
	} satisfies Record<TaskStatus, Look>,
	/**
	 * A task as it is now: an active one running, failing or dormant (not running, e.g. in safe mode), else how it ended.
	 * Each state its own colour, here and wherever a task's state shows (and `task` above matches it).
	 */
	taskState: {
		running: { tone: "success", label: "Running" },
		failing: { tone: "danger", label: "Failing" },
		dormant: { tone: "warning", label: "Dormant" },
		done: { tone: "info", label: "Done" },
		cancelled: { tone: "neutral", label: "Cancelled" },
		error: { tone: "halted", label: "Error" },
	} satisfies Record<TaskState, Look>,
	decree: {
		running: { tone: "neutral", label: "Running" },
		ok: { tone: "success", label: "Succeeded" },
		error: { tone: "danger", label: "Failed" },
		declined: { tone: "neutral", label: "Declined" },
	} satisfies Record<CommandStatus, Look>,
	handled: {
		ignored: { tone: "muted", label: "Ignored" },
		builtin: { tone: "outline", label: "Built-in" },
		decree: { tone: "neutral", label: "Decree" },
		task: { tone: "neutral", label: "Task" },
	} satisfies Record<HandledAs, Look>,
	role: {
		monarch: { tone: "neutral", label: "Monarch", icon: Crown },
		courtier: { tone: "outline", label: "Courtier", icon: Shield },
		stranger: { tone: "muted", label: "Stranger" },
	} satisfies Record<Role, Look>,
	/** A server's worker: red only when it crashed, amber while it isn't up yet, grey when someone stopped it. */
	worker: {
		running: { tone: "success", label: "Running" },
		starting: { tone: "warning", label: "Starting" },
		stopped: { tone: "neutral", label: "Stopped" },
		crashed: { tone: "danger", label: "Crashed" },
		unavailable: { tone: "muted", label: "Unavailable" },
	} satisfies Record<WorkerStatus, Look>,
} as const;

/** What a server's worker status means, for a tooltip. */
export const WORKER_HINT: Record<WorkerStatus, string> = {
	running: "Its worker is up: Herald answers there, and its tasks run.",
	starting: "Its worker is starting up.",
	stopped: "Stopped by the monarch: Herald doesn't answer there and its tasks are paused, restarts of Herald included, until it's started again.",
	crashed: "Its worker crashed. Herald retries a few times, waiting longer each time, then gives up until it's started again.",
	unavailable: "Discord hasn't sent this server yet, or it's in an outage.",
};

export type TaskState = "running" | "failing" | "dormant" | Exclude<TaskStatus, "active">;

/** What a task is doing now, from its row and whether it's running. */
export function taskState(t: { status: TaskStatus; running: boolean; failures: number | null }): TaskState {
	if (t.status !== "active") return t.status;
	if (!t.running) return "dormant";
	return t.failures ? "failing" : "running";
}

/** Why a task is in its state, for a tooltip. */
export const TASK_STATE_HINT: Record<TaskState, string> = {
	running: "Active and running: its listeners and timers are live.",
	failing: "Running, but its latest runs failed. Herald switches it off after repeated failures.",
	dormant: "Active but not running, e.g. Herald started in safe mode. It runs again on the next normal start, or restart it.",
	done: "Finished by itself.",
	cancelled: "Cancelled by someone.",
	error: "Switched off after it kept failing.",
};

export type BadgeKind = keyof typeof BADGES;

/** A status with what it's the status of, e.g. { kind: "task", status: "error" }. */
export type BadgeFor = { [K in BadgeKind]: { kind: K; status: keyof (typeof BADGES)[K] } }[BadgeKind];

export function lookOf({ kind, status }: BadgeFor): Look {
	// The union pairs each kind with its own statuses, which indexing by both at once can't express.
	return (BADGES[kind] as Record<string, Look>)[status as string]!;
}
