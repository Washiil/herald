/** Which Studio session a URL names. Pure, so `bun test` can check it; visit.svelte.ts holds the visit itself. */

/** The session a /studio URL's parameter names: null for a new task's (no parameter). Anything but a whole number names none that exists. */
export function namedSession(param: string | undefined): number | null {
	if (param === undefined) return null;
	return /^\d+$/.test(param) ? Number(param) : Number.NaN;
}
