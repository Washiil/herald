import { expect, test } from "bun:test";
import { cellText, hasTable, isSnowflake, resultColumns } from "./ask.ts";

test("result columns read their own cell, sort numbers as numbers, and show nulls and objects readably", () => {
	const rows = [
		["bell", 3, null],
		["horn", 12, { a: 1 }],
	];
	const columns = resultColumns(["key", "n", "extra"], rows);
	expect(columns.map((c) => [c.id, c.header, (c as { sortingFn?: string }).sortingFn])).toEqual([
		["0:key", "key", "alphanumeric"],
		["1:n", "n", "basic"],
		["2:extra", "extra", "alphanumeric"],
	]);
	const read = (c: (typeof columns)[number], row: unknown[]) => (c as unknown as { accessorFn: (r: unknown[]) => unknown }).accessorFn(row);
	expect(read(columns[1]!, rows[1]!)).toBe(12);
	expect([cellText(null), cellText({ a: 1 }), cellText(3)]).toEqual(["—", '{"a":1}', "3"]);
});

test("two result columns with the same name stay apart", () => {
	expect(resultColumns(["n", "n"], [[1, 2]]).map((c) => c.id)).toEqual(["0:n", "1:n"]);
});

test("ids are told from other numbers, and a markdown table from a stray pipe", () => {
	expect([isSnowflake("220264771214114817"), isSnowflake(568087768530419732), isSnowflake("106"), isSnowflake(null)]).toEqual([true, true, false, false]);
	expect(hasTable("Top:\n\n| who | n |\n|---|---|\n| a | 1 |")).toBe(true);
	expect(hasTable("| a | b |\n| :--- | ---: |")).toBe(true);
	expect(hasTable("x | y, and `a|b`")).toBe(false);
});
