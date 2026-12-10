/** Which Studio visit a URL belongs to. Pure, so `bun test` can check it; visit.svelte.ts holds the visit itself. */

/** The session a /studio URL's parameter names: null for a new task's (no parameter). Anything but a whole number names none that exists. */
export function namedSession(param: string | undefined): number | null {
	if (param === undefined) return null;
	return /^\d+$/.test(param) ? Number(param) : Number.NaN;
}

/**
 * Whether the visit showing session `shown` (null: a new task's, nothing typed yet) goes on when the URL names `named`. Only
 * when it's the same session, which is how the URL catches up once a new task's visit starts its session.
 */
export function keepsVisit(shown: number | null, named: number | null): boolean {
	return shown === named;
}
