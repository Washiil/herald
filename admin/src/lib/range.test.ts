import { expect, test } from "bun:test";
import { isDate, rangeProblem } from "./range.ts";

test("a range needs two whole dates, in order", () => {
	expect(isDate("2026-03-09")).toBe(true);
	expect(isDate("")).toBe(false);
	expect(rangeProblem("2026-03-01", "2026-03-09")).toBeNull();
	expect(rangeProblem("2026-03-01", "2026-03-01")).toBeNull();
	expect(rangeProblem("", "2026-03-09")).toBe("Pick both a first and a last day.");
	expect(rangeProblem("2026-03-10", "2026-03-09")).toBe("The first day must come before the last.");
});
