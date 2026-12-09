/** How every status reads as a badge, in one place: task and decree statuses, what a message was handled as, and roles. */
import type { Component } from "svelte";
import Crown from "@lucide/svelte/icons/crown";
import Shield from "@lucide/svelte/icons/shield";
import type { CommandStatus, HandledAs, Role, TaskStatus } from "$api";
import type { Tone } from "./tones.ts";

type Look = { tone: Tone; label: string; icon?: Component };

export const BADGES = {
	task: {
		active: { tone: "info", label: "active" },
		done: { tone: "success", label: "done" },
		cancelled: { tone: "neutral", label: "cancelled" },
		error: { tone: "danger", label: "error" },
	} satisfies Record<TaskStatus, Look>,
	decree: {
		running: { tone: "info", label: "running" },
		ok: { tone: "success", label: "ok" },
		error: { tone: "danger", label: "failed" },
	} satisfies Record<CommandStatus, Look>,
	handled: {
		ignored: { tone: "muted", label: "ignored" },
		builtin: { tone: "neutral", label: "built-in" },
		order: { tone: "gold", label: "order" },
		decree: { tone: "accent", label: "decree" },
	} satisfies Record<HandledAs, Look>,
	role: {
		monarch: { tone: "gold", label: "monarch", icon: Crown },
		courtier: { tone: "accent", label: "courtier", icon: Shield },
		stranger: { tone: "muted", label: "stranger" },
	} satisfies Record<Role, Look>,
} as const;

export type BadgeKind = keyof typeof BADGES;

/** A status with what it's the status of, e.g. { kind: "task", status: "error" }. */
export type BadgeFor = { [K in BadgeKind]: { kind: K; status: keyof (typeof BADGES)[K] } }[BadgeKind];

export function lookOf({ kind, status }: BadgeFor): Look {
	// The union pairs each kind with its own statuses, which indexing by both at once can't express.
	return (BADGES[kind] as Record<string, Look>)[status as string]!;
}
