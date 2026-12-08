<script lang="ts">
	import { createQuery } from "@tanstack/svelte-query";
	import type { AnyColumn } from "#lib/columns.ts";
	import type { OrderSummary } from "$api";
	import { sortable, when } from "#lib/columns.ts";
	import DataTable from "#lib/components/data-table.svelte";
	import EntityLink from "#lib/components/entity-link.svelte";
	import Truncated from "#lib/components/truncated.svelte";
	import { renderComponent } from "#lib/components/ui/data-table/index.js";
	import UserCell from "#lib/components/user-cell.svelte";
	import { queries } from "#lib/queries.ts";

	const orders = createQuery(() => queries.orders());
	const columns: AnyColumn<OrderSummary>[] = [
		{ accessorKey: "name", header: sortable("Order"), cell: ({ row }) => renderComponent(EntityLink, { kind: "order", id: row.original.name }) },
		{ accessorKey: "description", header: "Description", cell: ({ row }) => renderComponent(Truncated, { text: row.original.description }) },
		{ accessorKey: "owner_id", header: "Owner", cell: ({ row }) => renderComponent(UserCell, { id: row.original.owner_id, name: row.original.owner_id ? undefined : "the monarch" }) },
		{ accessorKey: "uses", header: sortable("Cast") },
		when("last_used_at", "Last cast"),
	];
</script>

<DataTable label="orders" data={orders.data} error={orders.error} {columns} filterable sorting={[{ id: "uses", desc: true }]} empty="No orders saved yet." />
