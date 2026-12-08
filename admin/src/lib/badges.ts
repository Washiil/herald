/** How every status reads as a badge, in one place: task and decree statuses, what a message was handled as, and roles. */
import type { CommandStatus, HandledAs, Role, TaskStatus } from "$api";
import type { BadgeVariant } from "./components/ui/badge/index.js";

type Tone = { variant: BadgeVariant; label: string };

export const BADGES = {
	task: {
		active: { variant: "secondary", label: "active" },
		done: { variant: "outline", label: "done" },
		cancelled: { variant: "outline", label: "cancelled" },
		error: { variant: "destructive", label: "error" },
	} satisfies Record<TaskStatus, Tone>,
	decree: {
		running: { variant: "secondary", label: "running" },
		ok: { variant: "outline", label: "ok" },
		error: { variant: "destructive", label: "failed" },
	} satisfies Record<CommandStatus, Tone>,
	handled: {
		ignored: { variant: "ghost", label: "ignored" },
		builtin: { variant: "outline", label: "built-in" },
		order: { variant: "secondary", label: "order" },
		decree: { variant: "default", label: "decree" },
	} satisfies Record<HandledAs, Tone>,
	role: {
		monarch: { variant: "default", label: "monarch" },
		courtier: { variant: "secondary", label: "courtier" },
		stranger: { variant: "ghost", label: "stranger" },
	} satisfies Record<Role, Tone>,
} as const;

export type BadgeKind = keyof typeof BADGES;

/** A status with what it's the status of, e.g. { kind: "task", status: "error" }. */
export type BadgeFor = { [K in BadgeKind]: { kind: K; status: keyof (typeof BADGES)[K] } }[BadgeKind];

export function toneOf({ kind, status }: BadgeFor): Tone {
	// The union pairs each kind with its own statuses, which indexing by both at once can't express.
	return (BADGES[kind] as Record<string, Tone>)[status as string]!;
}
