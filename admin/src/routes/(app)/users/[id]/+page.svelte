<script lang="ts">
	import { createQuery } from "@tanstack/svelte-query";
	import type { AnyColumn } from "#lib/columns.ts";
	import { page } from "$app/state";
	import type { OrderSummary } from "$api";
	import { sortable, taskColumns, when } from "#lib/columns.ts";
	import CourtActions from "#lib/components/court-actions.svelte";
	import DataTable from "#lib/components/data-table.svelte";
	import EntityLink from "#lib/components/entity-link.svelte";
	import RelativeTime from "#lib/components/relative-time.svelte";
	import SpendChart from "#lib/components/spend-chart.svelte";
	import StatusBadge from "#lib/components/status-badge.svelte";
	import { renderComponent } from "#lib/components/ui/data-table/index.js";
	import { Skeleton } from "#lib/components/ui/skeleton/index.js";
	import * as Tabs from "#lib/components/ui/tabs/index.js";
	import TimelineList from "#lib/components/timeline-list.svelte";
	import { count, usd } from "#lib/format.ts";
	import { queries } from "#lib/queries.ts";
	import { lastDays } from "#lib/days.ts";

	const user = createQuery(() => queries.user(page.params.id!));
	const u = $derived(user.data);

	const orderColumns: AnyColumn<OrderSummary>[] = [
		{ accessorKey: "name", header: sortable("Order"), cell: ({ row }) => renderComponent(EntityLink, { kind: "order", id: row.original.name }) },
		{ accessorKey: "description", header: "Description" },
		{ accessorKey: "uses", header: sortable("Cast") },
		when("last_used_at", "Last cast"),
	];
</script>

{#if user.isError}
	<p class="text-sm text-destructive" role="alert">{user.error.message}</p>
{:else if !u}
	<Skeleton class="h-24 w-full" />
{:else}
	<div class="grid gap-6">
		<header class="flex flex-wrap items-start gap-4">
			<div class="grid gap-1">
				<h2 class="flex items-center gap-2 text-xl font-semibold">{u.name ?? u.id} <StatusBadge kind="role" status={u.role} /></h2>
				<p class="text-sm text-muted-foreground">
					<span class="font-mono">{u.id}</span> · {count(u.decrees)} decrees · {usd(u.spend)} spent · {u.activeTasks} active tasks · last seen
					<RelativeTime at={u.lastSeen} />
				</p>
			</div>
			<div class="ml-auto flex gap-2"><CourtActions user={u} /></div>
		</header>

		<Tabs.Root value="timeline">
			<Tabs.List>
				<Tabs.Trigger value="timeline">Timeline</Tabs.Trigger>
				<Tabs.Trigger value="tasks">Tasks ({u.tasks.length})</Tabs.Trigger>
				<Tabs.Trigger value="orders">Orders ({u.orders.length})</Tabs.Trigger>
				<Tabs.Trigger value="spend">Spend</Tabs.Trigger>
			</Tabs.List>
			<Tabs.Content value="timeline" class="pt-4"><TimelineList history={{ messages: u.messages, decrees: u.recentDecrees, dms: u.dms }} /></Tabs.Content>
			<Tabs.Content value="tasks" class="pt-4">
				<DataTable label="their tasks" data={u.tasks} columns={taskColumns()} empty="No tasks." />
			</Tabs.Content>
			<Tabs.Content value="orders" class="pt-4">
				<DataTable label="their orders" data={u.orders} columns={orderColumns} empty="No orders." />
			</Tabs.Content>
			<Tabs.Content value="spend" class="pt-4"><SpendChart days={u.spendByDay} range={lastDays(30)} /></Tabs.Content>
		</Tabs.Root>
	</div>
{/if}
