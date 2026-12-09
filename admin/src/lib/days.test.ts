import { expect, test } from "bun:test";
import { byDay, change, dayHeading, dayKey, daysIn, lastDays } from "./days.ts";

test("days are local and every one of a range is listed, across month ends", () => {
	expect(dayKey(new Date(2026, 0, 5, 23, 59))).toBe("2026-01-05");
	expect(daysIn(+new Date(2026, 0, 30, 15), +new Date(2026, 1, 2))).toEqual(["2026-01-30", "2026-01-31", "2026-02-01"]);
	expect(lastDays(3, new Date(2026, 2, 1, 9))).toEqual(["2026-02-27", "2026-02-28", "2026-03-01"]);
});

test("day headings say today and yesterday, then the date", () => {
	const now = new Date(2026, 11, 9, 12);
	expect(dayHeading("2026-12-09", now)).toBe("Today");
	expect(dayHeading("2026-12-08", now)).toBe("Yesterday");
	expect(dayHeading("2026-12-01", now)).toContain("1");
	expect(dayHeading("2025-12-01", now)).toContain("2025");
});

test("items are grouped in runs of one day, keeping their order", () => {
	const at = [new Date(2026, 0, 2, 10), new Date(2026, 0, 2, 9), new Date(2026, 0, 1, 23)].map(Number);
	expect(byDay(at, (x) => x).map((g) => [g.day, g.items.length])).toEqual([
		["2026-01-02", 2],
		["2026-01-01", 1],
	]);
});

test("change is a fraction of the earlier figure, and nothing when there was none", () => {
	expect(change(15, 10)).toBeCloseTo(0.5);
	expect(change(5, 10)).toBeCloseTo(-0.5);
	expect(change(3, 0)).toBeNull();
});
