/**
 * Code versions in a Studio chat: every reply with code is one, numbered in order. A reply's code goes straight into the
 * editor unless the editor changed while Claude was writing; then it waits to be applied, so nothing typed is lost. Any
 * version can be loaded back. Pure, so `bun test` can check it.
 */
import type { StudioMessage } from "$api";

type Message = Pick<StudioMessage, "id" | "role" | "code">;

/** Each reply with code by its version number, from 1. */
export function versionNumbers(messages: Message[]): Map<number, number> {
	const numbers = new Map<number, number>();
	for (const m of messages) if (m.role === "assistant" && m.code !== null) numbers.set(m.id, numbers.size + 1);
	return numbers;
}

/** The code the turn a reply answers was sent with: the monarch's message before it. Null if there's none. */
export function sentWith(messages: Message[], replyId: number): string | null {
	const at = messages.findIndex((m) => m.id === replyId);
	return messages.slice(0, at).findLast((m) => m.role === "user")?.code ?? null;
}

/** Whether a reply's code goes straight into the editor: only if the editor still holds the code the turn was sent with. */
export const appliesAtOnce = (sent: string, draft: string): boolean => draft === sent;

/**
 * What a version offers: nothing to do when the editor holds it; "apply" when it's a reply held back because the editor
 * changed while Claude wrote; else "load", to go back to it.
 */
export type VersionAction = "current" | "apply" | "load";

export function versionAction(code: string, draft: string, heldBack: boolean): VersionAction {
	if (code === draft) return "current";
	return heldBack ? "apply" : "load";
}

/** How many lines `after` adds to `before` and takes away, by their longest common run of lines (as a diff counts them). */
export function lineChanges(before: string, after: string): { added: number; removed: number } {
	const a = before ? before.split("\n") : [];
	const b = after ? after.split("\n") : [];
	// The common length, a row of the usual table at a time.
	let previous = new Uint32Array(b.length + 1);
	let current = new Uint32Array(b.length + 1);
	for (const line of a) {
		for (let j = 1; j <= b.length; j++) current[j] = line === b[j - 1] ? previous[j - 1]! + 1 : Math.max(previous[j]!, current[j - 1]!);
		[previous, current] = [current, previous];
	}
	const common = previous[b.length]!;
	return { added: b.length - common, removed: a.length - common };
}
