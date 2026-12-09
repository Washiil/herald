/** Turning an answer's result table into what the shared table shows. Pure (types only), so `bun test` can check it. */
import type { AnyColumn } from "./table.ts";

export type Row = unknown[];

/** A cell as text: null as a dash, objects as JSON. */
export function cellText(value: unknown): string {
	if (value === null || value === undefined) return "—";
	if (typeof value === "object") return JSON.stringify(value);
	return String(value);
}

/** A Discord id (a user, say), as results hold them: 17 to 20 digits, as text or a number. */
export function isSnowflake(value: unknown): value is string | number {
	return (typeof value === "string" || typeof value === "number") && /^\d{17,20}$/.test(String(value));
}

/** Whether markdown has a table in it (a header row, then a |---| line). */
export function hasTable(markdown: string): boolean {
	return /^\s*\|.*\|\s*\n\s*\|?\s*:?-{3,}/m.test(markdown);
}

/**
 * One sortable column per result column; numbers sort as numbers, the rest as text. `show` draws a cell (say, an id as
 * the person's name); without it, or when it returns undefined, the cell is its text.
 */
export function resultColumns(columns: string[], rows: Row[], show?: (value: unknown) => unknown): AnyColumn<Row>[] {
	return columns.map((name, i) => ({
		id: `${i}:${name}`,
		header: name,
		accessorFn: (row: Row) => row[i],
		cell: ({ getValue }: { getValue: () => unknown }) => show?.(getValue()) ?? cellText(getValue()),
		sortingFn: rows.every((r) => r[i] === null || typeof r[i] === "number") ? "basic" : "alphanumeric",
	}));
}
