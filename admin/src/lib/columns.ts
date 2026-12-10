/** Table columns more than one page shows, and the pieces columns are made of. */
import type { HeaderContext } from "@tanstack/table-core";
import type { DecreeSummary, TaskSummary } from "$api";
import DecreeBy from "./components/decree-by.svelte";
import EntityLink from "./components/entity-link.svelte";
import RelativeTime from "./components/relative-time.svelte";
import SortHeader from "./components/sort-header.svelte";
import StatusBadge from "./components/status-badge.svelte";
import StatusDot from "./components/status-dot.svelte";
import Truncated from "./components/truncated.svelte";
import UserCell from "./components/user-cell.svelte";
import { renderComponent } from "./components/ui/data-table/index.js";
import { TASK_STATE_HINT, taskState } from "./badges.ts";
import { usd } from "./format.ts";
import type { AnyColumn } from "./table.ts";

export type { AnyColumn } from "./table.ts";

/** A header that sorts its column when clicked. */
export const sortable =
	<T>(title: string) =>
	({ column }: HeaderContext<T, unknown>) =>
		renderComponent(SortHeader<T>, { column, title });

/** A time column; `precise` shows clock times for today and yesterday, where rows come in bursts. */
export const when = <T>(key: keyof T & string, title: string, precise = false): AnyColumn<T> => ({
	accessorKey: key,
	header: sortable(title),
	cell: ({ getValue }) => renderComponent(RelativeTime, { at: getValue() as number | null, precise }),
});

export const decreeColumns: AnyColumn<DecreeSummary>[] = [
	{ accessorKey: "id", header: sortable("Decree"), cell: ({ row }) => renderComponent(EntityLink, { kind: "decree", id: row.original.id }) },
	{ ...when<DecreeSummary>("at", "When", true), meta: { minor: true } },
	{ id: "by", accessorFn: (d) => d.by.name ?? d.by.id, header: sortable("Given by"), cell: ({ row }) => renderComponent(DecreeBy, { decree: row.original }), meta: { minor: true } },
	{ accessorKey: "text", header: "Decree text", cell: ({ row }) => renderComponent(Truncated, { text: row.original.text, max: 90, expand: false }) },
	{ accessorKey: "status", header: sortable("Status"), cell: ({ row }) => renderComponent(StatusDot, { kind: "decree", status: row.original.status }) },
	{ accessorKey: "cost", header: sortable("Cost"), cell: ({ row }) => usd(row.original.cost), meta: { numeric: true, minor: true } },
];

interface TaskColumnOptions {
	/** A last column, e.g. restart and cancel on the tasks page. */
	actions?: AnyColumn<TaskSummary>;
	/** The owner column; left out where every task has the same owner (a user's page). */
	owner?: boolean;
	/** The tasks shown: the last-error column is left out when none has an error. */
	rows?: TaskSummary[];
}

/** Task columns, without the ones that would say nothing for these tasks. */
export function taskColumns({ actions, owner = true, rows }: TaskColumnOptions = {}): AnyColumn<TaskSummary>[] {
	const errors = !rows || rows.some((t) => t.last_error);
	const columns: (AnyColumn<TaskSummary> | false)[] = [
		{ accessorKey: "id", header: sortable("Task"), cell: ({ row }) => renderComponent(EntityLink, { kind: "task", id: row.original.id }) },
		{
			accessorKey: "description",
			header: "Description",
			// Narrower while a last error shares the row, so the table fits the page.
			cell: ({ row }) => renderComponent(Truncated, { text: row.original.description, expand: false, width: errors ? "max-w-[50vw] md:max-w-xs xl:max-w-sm" : undefined }),
		},
		owner && {
			id: "owner",
			accessorFn: (t) => t.owner.name ?? t.owner.id,
			header: sortable("Owner"),
			cell: ({ row }) => renderComponent(UserCell, row.original.owner),
			meta: { minor: true },
		},
		{
			id: "state",
			accessorFn: (t) => taskState(t),
			header: sortable("State"),
			cell: ({ row }) => renderComponent(StatusBadge, { kind: "taskState", status: taskState(row.original), title: TASK_STATE_HINT[taskState(row.original)] }),
		},
		{ accessorKey: "runs", header: sortable("Runs"), meta: { numeric: true, minor: true } },
		{ ...when<TaskSummary>("last_run_at", "Last run"), meta: { minor: true } },
		errors && {
			id: "error",
			accessorFn: (t) => t.last_error ?? "",
			header: "Last error",
			cell: ({ row }) =>
				renderComponent(Truncated, {
					text: `${row.original.failures ? `${row.original.failures}× in a row: ` : ""}${row.original.last_error ?? ""}`,
					// Red only for a live task's: an ended one's last error is history (its badge says how it ended).
					tone: row.original.status === "active" ? "error" : undefined,
					expand: false,
					width: "max-w-[40vw] md:max-w-48 xl:max-w-60",
				}),
			meta: { minor: true },
		},
		actions ?? false,
	];
	return columns.filter((c) => c !== false);
}
