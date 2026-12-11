/** How the panel writes money, times and sizes. Intl only. */

const USD = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 2 });
const SMALL_USD = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumSignificantDigits: 2 });
const RELATIVE = new Intl.RelativeTimeFormat("en", { numeric: "auto" });
const NUMBER = new Intl.NumberFormat("en-US");

/** Dollars; amounts under a cent keep two significant digits so they don't all read $0.00. */
export function usd(amount: number): string {
	return amount > 0 && amount < 0.01 ? SMALL_USD.format(amount) : USD.format(amount);
}

export function count(n: number): string {
	return NUMBER.format(n);
}

/** "1 member", "1,204 members": a count and its noun, made plural with an s. */
export function plural(n: number, noun: string): string {
	return `${count(n)} ${noun}${n === 1 ? "" : "s"}`;
}

const STEPS: [Intl.RelativeTimeFormatUnit, number][] = [
	["second", 60],
	["minute", 60],
	["hour", 24],
	["day", 30],
	["month", 12],
	["year", Number.POSITIVE_INFINITY],
];

/** "3 minutes ago", "yesterday". */
export function ago(at: number, now = Date.now()): string {
	let value = (at - now) / 1000;
	for (const [unit, size] of STEPS) {
		if (Math.abs(value) < size) return RELATIVE.format(Math.round(value), unit);
		value /= size;
	}
	return RELATIVE.format(Math.round(value), "year");
}

/** "2d 3h", "4m 12s". */
export function duration(seconds: number): string {
	const parts: [number, string][] = [
		[Math.floor(seconds / 86_400), "d"],
		[Math.floor((seconds % 86_400) / 3600), "h"],
		[Math.floor((seconds % 3600) / 60), "m"],
		[Math.floor(seconds % 60), "s"],
	];
	const first = parts.findIndex(([n]) => n > 0);
	if (first === -1) return "0s";
	return parts
		.slice(first, first + 2)
		.map(([n, u]) => `${n}${u}`)
		.join(" ");
}

const BYTE_UNITS = ["B", "KB", "MB", "GB", "TB"];

/** "212 MB". */
export function bytes(n: number): string {
	let value = n;
	let unit = 0;
	while (value >= 1024 && unit < BYTE_UNITS.length - 1) {
		value /= 1024;
		unit++;
	}
	return `${value < 10 && unit > 0 ? value.toFixed(1) : Math.round(value)} ${BYTE_UNITS[unit]}`;
}

/** A clock time for a log line: "14:03:22". */
export function clock(at: number): string {
	return new Date(at).toLocaleTimeString(undefined, { hour12: false });
}

/** A model id as people say it: "claude-opus-5-5" is "Opus 5.5"; ids of another shape are kept. */
export function modelName(id: string): string {
	const match = /^claude-([a-z]+)-(\d+)(?:-(\d+))?$/.exec(id);
	if (!match) return id;
	const [, family, major, minor] = match;
	return `${family![0]!.toUpperCase()}${family!.slice(1)} ${major}${minor ? `.${minor}` : ""}`;
}

/** "Good morning" before noon, "Good afternoon" before six, "Good evening" after. */
export function greeting(now = new Date()): string {
	const hour = now.getHours();
	if (hour < 12) return "Good morning";
	return hour < 18 ? "Good afternoon" : "Good evening";
}

/**
 * A time precise enough to tell a burst apart: the clock time today ("21:44:10"), "yesterday 21:44", then how long ago.
 * For lists where many rows happened within minutes of each other.
 */
export function stamp(at: number, now = new Date()): string {
	const then = new Date(at);
	const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
	if (at >= midnight) return clock(at);
	if (at >= midnight - 86_400_000) return `yesterday ${then.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit", hour12: false })}`;
	return ago(at, +now);
}
