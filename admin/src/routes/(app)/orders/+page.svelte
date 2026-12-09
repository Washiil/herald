<script lang="ts">
	import { createQuery } from "@tanstack/svelte-query";
	import type { AnyColumn } from "#lib/columns.ts";
	import type { OrderSummary } from "$api";
	import { sortable, when } from "#lib/columns.ts";
	import DataTable from "#lib/components/data-table.svelte";
	import EntityLink from "#lib/components/entity-link.svelte";
	import PageHeader from "#lib/components/page-header.svelte";
	import RelativeTime from "#lib/components/relative-time.svelte";
	import { renderComponent } from "#lib/components/ui/data-table/index.js";
	import UserCell from "#lib/components/user-cell.svelte";
	import { queries } from "#lib/queries.ts";

	const orders = createQuery(() => queries.orders());
	const columns: AnyColumn<OrderSummary>[] = [
		{ accessorKey: "name", header: sortable("Order"), cell: ({ row }) => renderComponent(EntityLink, { kind: "order", id: row.original.name }) },
		{ accessorKey: "description", header: "What it does" },
		{
			id: "owner",
			accessorFn: (o) => o.owner.name ?? o.owner.id,
			header: sortable("Owner"),
			cell: ({ row }) => renderComponent(UserCell, row.original.owner),
			meta: { minor: true },
		},
		{ accessorKey: "uses", header: sortable("Cast"), meta: { numeric: true } },
		{ ...when<OrderSummary>("last_used_at", "Last cast"), meta: { minor: true } },
	];
</script>

<PageHeader description="Saved commands: “@herald roll-call” runs the saved code at once, with no Claude call. Make one by asking Herald in plain English.">
	{#snippet meta()}{#if orders.data}<span class="rounded-full bg-muted px-2 text-xs text-muted-foreground tabular-nums">{orders.data.length}</span>{/if}{/snippet}
</PageHeader>

<DataTable
	label="orders"
	data={orders.data}
	error={orders.error}
	{columns}
	filterable
	href={(o) => `/orders/${o.name}`}
	sorting={[{ id: "uses", desc: true }]}
	empty="No orders yet. Ask Herald to “make an order called roll-call that pings everyone online”."
>
	{#snippet card(o)}
		<div class="grid min-w-0 gap-1">
			<span class="font-mono text-sm font-medium">{o.name}</span>
			<span class="line-clamp-2 text-sm text-muted-foreground">{o.description}</span>
			<span class="text-xs text-muted-foreground">{o.owner.name ?? o.owner.id} · cast {o.uses}× · last <RelativeTime at={o.last_used_at} /></span>
		</div>
	{/snippet}
</DataTable>
