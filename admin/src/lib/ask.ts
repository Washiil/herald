/** Turning an answer's result table into what the shared table shows. Pure (types only), so `bun test` can check it. */
import type { AnyColumn } from "./table.ts";

export type Row = unknown[];

/** A cell as text: null as a dash, objects as JSON. */
export function cellText(value: unknown): string {
	if (value === null || value === undefined) return "—";
	if (typeof value === "object") return JSON.stringify(value);
	return String(value);
}

/** One sortable column per result column; numbers sort as numbers, the rest as text. */
export function resultColumns(columns: string[], rows: Row[]): AnyColumn<Row>[] {
	return columns.map((name, i) => ({
		id: `${i}:${name}`,
		header: name,
		accessorFn: (row: Row) => row[i],
		cell: ({ getValue }: { getValue: () => unknown }) => cellText(getValue()),
		sortingFn: rows.every((r) => r[i] === null || typeof r[i] === "number") ? "basic" : "alphanumeric",
	}));
}
