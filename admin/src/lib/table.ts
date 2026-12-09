import type { ColumnDef, RowData } from "@tanstack/table-core";

/**
 * A column of any value type. Each column's value type differs (a status, a number, a time), and TanStack
 * types a list of them only with `any` there; this is the one place that says so.
 */
// biome-ignore lint/suspicious/noExplicitAny: see above
export type AnyColumn<T> = ColumnDef<T, any>;

declare module "@tanstack/table-core" {
	/** How the shared table lays a column out. */
	// biome-ignore lint/correctness/noUnusedVariables: the type parameters must match TanStack's declaration
	interface ColumnMeta<TData extends RowData, TValue> {
		/** Figures: right-aligned, in tabular digits. */
		numeric?: boolean;
		/** Left out on narrow screens, where only the columns that matter most fit. */
		minor?: boolean;
	}
}
