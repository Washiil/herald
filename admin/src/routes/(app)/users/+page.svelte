<script lang="ts">
	import { createQuery } from "@tanstack/svelte-query";
	import type { AnyColumn } from "#lib/columns.ts";
	import type { UserSummary } from "$api";
	import { sortable, when } from "#lib/columns.ts";
	import DataTable from "#lib/components/data-table.svelte";
	import StatusBadge from "#lib/components/status-badge.svelte";
	import { renderComponent } from "#lib/components/ui/data-table/index.js";
	import UserCell from "#lib/components/user-cell.svelte";
	import { count, usd } from "#lib/format.ts";
	import { queries } from "#lib/queries.ts";

	const users = createQuery(() => queries.users());

	const columns: AnyColumn<UserSummary>[] = [
		{ accessorKey: "role", header: sortable("Role"), cell: ({ row }) => renderComponent(StatusBadge, { kind: "role", status: row.original.role }) },
		{ accessorKey: "name", header: sortable("Name"), cell: ({ row }) => renderComponent(UserCell, { id: row.original.id, name: row.original.name }) },
		{ accessorKey: "decrees", header: sortable("Decrees"), cell: ({ row }) => count(row.original.decrees) },
		{ accessorKey: "spend", header: sortable("Spend"), cell: ({ row }) => usd(row.original.spend) },
		{ accessorKey: "activeTasks", header: sortable("Active tasks") },
		when("lastSeen", "Last seen"),
	];
</script>

<DataTable
	label="users"
	data={users.data}
	error={users.error}
	{columns}
	filterable
	sorting={[{ id: "lastSeen", desc: true }]}
	empty="Nobody has written to Herald yet."
/>
