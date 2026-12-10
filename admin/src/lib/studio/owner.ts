/** Whom what's open in the Studio acts for, when it isn't the viewer. Pure, so `bun test` can check it. */
import type { Person } from "$api";

/**
 * What the desk says when the session open acts for someone other than `viewer` (their id): it's someone else's session
 * (the monarch at a courtier's), which starts and changes its owner's tasks on Herald's own model; or it's the viewer's,
 * linked to someone else's task, whose code then starts and runs as them. Null when it's all the viewer's own.
 */
export function ownerNotice(viewer: string | undefined, session: Person | null, task: Person | null): string | null {
	const name = (p: Person) => p.name ?? "Its owner";
	if (session && session.id !== viewer) return `${name(session)}'s session: it starts and changes their tasks, on Herald's model.`;
	if (task && task.id !== viewer) return `Linked to ${name(task)}'s task: what it starts or updates runs as them.`;
	return null;
}
