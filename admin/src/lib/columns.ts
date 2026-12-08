/** Table columns more than one page shows, and the pieces columns are made of. */
import type { ColumnDef, HeaderContext } from "@tanstack/table-core";
import type { DecreeSummary, TaskSummary } from "$api";
import EntityLink from "./components/entity-link.svelte";
import RelativeTime from "./components/relative-time.svelte";
import SortHeader from "./components/sort-header.svelte";
import StatusBadge from "./components/status-badge.svelte";
import Truncated from "./components/truncated.svelte";
import UserCell from "./components/user-cell.svelte";
import { renderComponent } from "./components/ui/data-table/index.js";
import { usd } from "./format.ts";

/**
 * A column of any value type. Each column's value type differs (a status, a number, a time), and TanStack
 * types a list of them only with `any` there; this is the one place that says so.
 */
// biome-ignore lint/suspicious/noExplicitAny: see above
export type AnyColumn<T> = ColumnDef<T, any>;

/** A header that sorts its column when clicked. */
export const sortable =
	<T>(title: string) =>
	({ column }: HeaderContext<T, unknown>) =>
		renderComponent(SortHeader<T>, { column, title });

export const when = <T>(key: keyof T & string, title: string): AnyColumn<T> => ({
	accessorKey: key,
	header: sortable(title),
	cell: ({ getValue }) => renderComponent(RelativeTime, { at: getValue() as number | null }),
});

export const decreeColumns: AnyColumn<DecreeSummary>[] = [
	{ accessorKey: "id", header: sortable("Decree"), cell: ({ row }) => renderComponent(EntityLink, { kind: "decree", id: row.original.id }) },
	when("at", "When"),
	{ accessorKey: "user_id", header: "Given by", cell: ({ row }) => renderComponent(UserCell, { id: row.original.user_id }) },
	{ accessorKey: "text", header: "Text", cell: ({ row }) => renderComponent(Truncated, { text: row.original.text }) },
	{ accessorKey: "status", header: sortable("Status"), cell: ({ row }) => renderComponent(StatusBadge, { kind: "decree", status: row.original.status }) },
	{ accessorKey: "cost", header: sortable("Cost"), cell: ({ row }) => usd(row.original.cost) },
];

/** Task columns; `actions` adds a last column (restart and cancel on the tasks page). */
export function taskColumns(actions?: AnyColumn<TaskSummary>): AnyColumn<TaskSummary>[] {
	return [
		{ accessorKey: "id", header: sortable("Task"), cell: ({ row }) => renderComponent(EntityLink, { kind: "task", id: row.original.id }) },
		{ accessorKey: "description", header: "Description", cell: ({ row }) => renderComponent(Truncated, { text: row.original.description }) },
		{ accessorKey: "owner_id", header: "Owner", cell: ({ row }) => renderComponent(UserCell, { id: row.original.owner_id, name: row.original.owner_id ? undefined : "the monarch" }) },
		{ accessorKey: "status", header: sortable("Status"), cell: ({ row }) => renderComponent(StatusBadge, { kind: "task", status: row.original.status }) },
		{
			id: "running",
			accessorFn: (t) => (t.status !== "active" ? "" : t.running ? "running" : "dormant"),
			header: sortable("Running"),
			cell: ({ getValue }) => getValue() as string,
		},
		{ accessorKey: "runs", header: sortable("Runs") },
		when("last_run_at", "Last run"),
		{ accessorKey: "failures", header: sortable("Failing"), cell: ({ row }) => (row.original.failures ? `${row.original.failures}× in a row` : "") },
		{ accessorKey: "last_error", header: "Last error", cell: ({ row }) => renderComponent(Truncated, { text: row.original.last_error ?? "", tone: "error" }) },
		...(actions ? [actions] : []),
	];
}
