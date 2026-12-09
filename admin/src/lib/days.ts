/**
 * Local days as Herald's API names them (YYYY-MM-DD), for charts that want every day of a range, and for
 * lists grouped by day. Pure, so `bun test` can check it.
 */

/** A time's local day, YYYY-MM-DD. */
export function dayKey(at: number | Date): string {
	const d = new Date(at);
	return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** Midnight starting a YYYY-MM-DD day, locally. */
export function dayStart(key: string): Date {
	const [year, month, day] = key.split("-").map(Number);
	return new Date(year!, month! - 1, day!);
}

/** Every day from the one `from` falls on to the one before `to` (ms; `to` exclusive), oldest first. */
export function daysIn(from: number, to: number): string[] {
	const keys: string[] = [];
	for (const d = new Date(dayStart(dayKey(from))); +d < to; d.setDate(d.getDate() + 1)) keys.push(dayKey(d));
	return keys;
}

/** The last `n` days, today included, oldest first. */
export function lastDays(n: number, now = new Date()): string[] {
	const first = dayStart(dayKey(now));
	first.setDate(first.getDate() - (n - 1));
	const end = dayStart(dayKey(now));
	end.setDate(end.getDate() + 1);
	return daysIn(+first, +end);
}

/** "Dec 6". */
export function shortDay(key: string): string {
	return dayStart(key).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

/** A day as a heading over that day's items: "Today", "Yesterday", "Monday, Dec 6", or with the year when it isn't this one. */
export function dayHeading(key: string, now = new Date()): string {
	const today = dayKey(now);
	const yesterday = new Date(dayStart(today));
	yesterday.setDate(yesterday.getDate() - 1);
	if (key === today) return "Today";
	if (key === dayKey(yesterday)) return "Yesterday";
	const day = dayStart(key);
	const sameYear = day.getFullYear() === now.getFullYear();
	return day.toLocaleDateString(undefined, { weekday: "long", month: "short", day: "numeric", ...(sameYear ? {} : { year: "numeric" }) });
}

/** Items in runs of the same local day, newest-first order kept. */
export function byDay<T>(items: T[], at: (item: T) => number): { day: string; items: T[] }[] {
	const groups: { day: string; items: T[] }[] = [];
	for (const item of items) {
		const day = dayKey(at(item));
		const last = groups.at(-1);
		if (last?.day === day) last.items.push(item);
		else groups.push({ day, items: [item] });
	}
	return groups;
}

/** How much `current` changed on `previous`, as a fraction (0.25 is up a quarter); null when there's nothing to compare with. */
export function change(current: number, previous: number): number | null {
	if (previous === 0) return null;
	return (current - previous) / previous;
}
