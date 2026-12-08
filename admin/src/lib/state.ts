/**
 * Saving task.state from the panel without undoing the task's own progress: only the keys the reader
 * changed are sent (Herald sets those and keeps the rest). Pure, so `bun test` can check it.
 */

/** Whether two JSON values are the same, however their keys are ordered. */
export function sameJson(a: unknown, b: unknown): boolean {
	if (a === b) return true;
	if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
	if (Array.isArray(a) !== Array.isArray(b)) return false;
	const keysA = Object.keys(a);
	const keysB = Object.keys(b);
	if (keysA.length !== keysB.length) return false;
	return keysA.every((k) => k in b && sameJson((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

/**
 * The keys of `draft` whose values differ from `loaded` (the state the editor started from). A key the
 * reader deleted isn't sent: Herald only sets keys, so deleting one isn't possible from here.
 */
export function stateChanges(loaded: Record<string, unknown>, draft: Record<string, unknown>): Record<string, unknown> {
	return Object.fromEntries(Object.entries(draft).filter(([key, value]) => !(key in loaded) || !sameJson(loaded[key], value)));
}
