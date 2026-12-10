/** How the panel shows who someone is. Pure, so `bun test` can check it. */
import type { SessionUser } from "$api";

/** Whether the session's user is the monarch: the only one who may change anything that isn't a courtier's own. */
export const isMonarch = (user: Pick<SessionUser, "role"> | null | undefined): boolean => user?.role === "monarch";

/**
 * Whether `user` may change something with an owner (a task: `owner_id` is its courtier's, null for the monarch's): the
 * monarch anything, a courtier only their own, nobody known nothing. Herald decides the same on every change it's sent.
 */
export function mayChange(user: Pick<SessionUser, "id" | "role"> | null | undefined, owned: { owner_id: string | null }): boolean {
	if (isMonarch(user)) return true;
	return user?.role === "courtier" && owned.owner_id === user.id;
}

/** What a courtier may do in the panel, for wherever it says so. */
export const COURTIER_POWERS = "You can build and change your own tasks and Studio sessions, and ask Claude about anything you can see; everything else here is read-only.";

/** Up to two letters standing for a name, for a picture that's missing: "The Queen" is "TQ", "colden_" is "C". */
export function initials(name: string): string {
	const words = name.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
	const letters = [words[0], words.length > 1 ? words.at(-1) : undefined].map((word) => (word ? Array.from(word)[0] : ""));
	return letters.join("").toLocaleUpperCase() || "?";
}
