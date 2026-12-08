/** How the panel shows who someone is. Pure, so `bun test` can check it. */
import type { SessionUser } from "$api";

/** Whether the session's user is the monarch: the only one who may change anything (Herald refuses a courtier's changes too). */
export const isMonarch = (user: Pick<SessionUser, "role"> | null | undefined): boolean => user?.role === "monarch";

/** Up to two letters standing for a name, for a picture that's missing: "The Queen" is "TQ", "colden_" is "C". */
export function initials(name: string): string {
	const words = name.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
	const letters = [words[0], words.length > 1 ? words.at(-1) : undefined].map((word) => (word ? Array.from(word)[0] : ""));
	return letters.join("").toLocaleUpperCase() || "?";
}
