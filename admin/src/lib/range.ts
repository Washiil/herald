/** Days as the date inputs hold them (YYYY-MM-DD). Herald turns them into times itself, in its own time zone. */

/** Whether `text` is a whole date, as a cleared or half-typed date input isn't. */
export function isDate(text: string): boolean {
	return /^\d{4}-\d{2}-\d{2}$/.test(text);
}

/** Why two days can't be a range, or null if they can. */
export function rangeProblem(from: string, to: string): string | null {
	if (!isDate(from) || !isDate(to)) return "Pick both a first and a last day.";
	if (from > to) return "The first day must come before the last.";
	return null;
}
