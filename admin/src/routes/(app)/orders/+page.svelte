<script lang="ts">
	import Plus from "@lucide/svelte/icons/plus";
	import { createQuery } from "@tanstack/svelte-query";
	import type { AnyColumn } from "#lib/columns.ts";
	import type { OrderSummary } from "$api";
	import { sortable, when } from "#lib/columns.ts";
	import DataTable from "#lib/components/data-table.svelte";
	import EntityLink from "#lib/components/entity-link.svelte";
	import MonarchOnly from "#lib/components/monarch-only.svelte";
	import PageHeader from "#lib/components/page-header.svelte";
	import RelativeTime from "#lib/components/relative-time.svelte";
	import StudioLink from "#lib/components/studio-link.svelte";
	import { Button } from "#lib/components/ui/button/index.js";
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
		{ id: "studio", header: "", cell: ({ row }) => renderComponent(StudioLink, { kind: "order", id: row.original.name }) },
	];
</script>

<PageHeader description="Saved commands: “@herald roll-call” runs the saved code at once, with no Claude call. Ask Herald for one in plain English, or build one in the Studio.">
	{#snippet meta()}{#if orders.data}<span class="text-muted-foreground tabular-nums">{orders.data.length}</span>{/if}{/snippet}
	{#snippet actions()}
		<MonarchOnly><Button href="/studio?kind=order" title="Write an order with Claude in the Studio"><Plus /> New order</Button></MonarchOnly>
	{/snippet}
</PageHeader>

<DataTable
	label="orders"
	data={orders.data}
	error={orders.error}
	retry={orders.refetch}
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
