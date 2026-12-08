import type { ColumnDef } from "@tanstack/table-core";

/**
 * A column of any value type. Each column's value type differs (a status, a number, a time), and TanStack
 * types a list of them only with `any` there; this is the one place that says so.
 */
// biome-ignore lint/suspicious/noExplicitAny: see above
export type AnyColumn<T> = ColumnDef<T, any>;
