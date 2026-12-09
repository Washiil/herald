/** How every status reads as a badge, in one place: task and decree statuses, what a message was handled as, and roles. */
import type { Component } from "svelte";
import Crown from "@lucide/svelte/icons/crown";
import Shield from "@lucide/svelte/icons/shield";
import type { CommandStatus, HandledAs, Role, TaskStatus } from "$api";
import type { Tone } from "./tones.ts";

type Look = { tone: Tone; label: string; icon?: Component };

export const BADGES = {
	task: {
		active: { tone: "success", label: "active" },
		done: { tone: "neutral", label: "done" },
		cancelled: { tone: "muted", label: "cancelled" },
		error: { tone: "danger", label: "error" },
	} satisfies Record<TaskStatus, Look>,
	/** A task as it is now: an active one running, failing or dormant (not running, e.g. in safe mode), else how it ended. */
	taskState: {
		running: { tone: "success", label: "running" },
		failing: { tone: "danger", label: "failing" },
		dormant: { tone: "warning", label: "dormant" },
		done: { tone: "neutral", label: "done" },
		cancelled: { tone: "muted", label: "cancelled" },
		error: { tone: "danger", label: "error" },
	} satisfies Record<TaskState, Look>,
	decree: {
		running: { tone: "neutral", label: "running" },
		ok: { tone: "success", label: "ok" },
		error: { tone: "danger", label: "failed" },
	} satisfies Record<CommandStatus, Look>,
	handled: {
		ignored: { tone: "muted", label: "ignored" },
		builtin: { tone: "outline", label: "built-in" },
		order: { tone: "neutral", label: "order" },
		decree: { tone: "neutral", label: "decree" },
	} satisfies Record<HandledAs, Look>,
	role: {
		monarch: { tone: "neutral", label: "monarch", icon: Crown },
		courtier: { tone: "outline", label: "courtier", icon: Shield },
		stranger: { tone: "muted", label: "stranger" },
	} satisfies Record<Role, Look>,
} as const;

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
