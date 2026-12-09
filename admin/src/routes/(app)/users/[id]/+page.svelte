<script lang="ts">
	import { createQuery } from "@tanstack/svelte-query";
	import type { AnyColumn } from "#lib/columns.ts";
	import { page } from "$app/state";
	import { toast } from "svelte-sonner";
	import type { OrderSummary, UserHistory } from "$api";
	import { api } from "#lib/api.ts";
	import { joined } from "#lib/timeline.ts";
	import { sortable, taskColumns, when } from "#lib/columns.ts";
	import CourtActions from "#lib/components/court-actions.svelte";
	import DataTable from "#lib/components/data-table.svelte";
	import EntityLink from "#lib/components/entity-link.svelte";
	import PageHeader from "#lib/components/page-header.svelte";
	import RelativeTime from "#lib/components/relative-time.svelte";
	import SpendChart from "#lib/components/spend-chart.svelte";
	import StatusBadge from "#lib/components/status-badge.svelte";
	import TaskRow from "#lib/components/task-row.svelte";
	import TimelineList from "#lib/components/timeline-list.svelte";
	import * as Card from "#lib/components/ui/card/index.js";
	import { renderComponent } from "#lib/components/ui/data-table/index.js";
	import { Skeleton } from "#lib/components/ui/skeleton/index.js";
	import * as Tabs from "#lib/components/ui/tabs/index.js";
	import UserAvatar from "#lib/components/user-avatar.svelte";
	import { nameDetail } from "#lib/crumb.svelte.ts";
	import { lastDays } from "#lib/days.ts";
	import { count, usd } from "#lib/format.ts";
	import { queries } from "#lib/queries.ts";

	const user = createQuery(() => queries.user(page.params.id!));
	const u = $derived(user.data);
	nameDetail(() => u?.name);

	/** Older stretches of their history, loaded on request, oldest last. */
	let earlier = $state<UserHistory[]>([]);
	let loadingOlder = $state(false);
	/** Where the latest stretch ended when the older ones were loaded: if a refetch moves it, they'd leave a gap, so they go. */
	let anchor: number | null | undefined;
	$effect(() => {
		const older = u?.older;
		if (older !== anchor) earlier = [];
		anchor = older;
	});
	const next = $derived(earlier.length ? earlier.at(-1)!.older : (u?.older ?? null));
	const history = $derived(u ? joined([u, ...earlier].map((h) => ({ messages: h.messages, decrees: h.recentDecrees, dms: h.dms }))) : null);

	async function loadOlder() {
		if (next === null || loadingOlder) return;
		loadingOlder = true;
		try {
			earlier.push(await api.get<UserHistory>(`/api/users/${page.params.id}/history?before=${next}`));
		} catch (err) {
			toast.error(err instanceof Error ? err.message : "Couldn't load older history.");
		} finally {
			loadingOlder = false;
		}
	}

	const orderColumns: AnyColumn<OrderSummary>[] = [
		{ accessorKey: "name", header: sortable("Order"), cell: ({ row }) => renderComponent(EntityLink, { kind: "order", id: row.original.name }) },
		{ accessorKey: "description", header: "Description" },
		{ accessorKey: "uses", header: sortable("Cast"), meta: { numeric: true } },
		when("last_used_at", "Last cast"),
	];
</script>

{#if user.isError}
	<p class="text-sm text-destructive" role="alert">{user.error.message}</p>
{:else if !u}
	<Skeleton class="mb-6 h-16 w-full" />
	<Skeleton class="h-96 w-full" />
{:else}
	<PageHeader title={u.name ?? u.id} description={null}>
		{#snippet leading()}<UserAvatar user={{ name: u.name ?? "?", avatar: u.avatar }} class="size-14 text-lg" />{/snippet}
		{#snippet meta()}
			<StatusBadge kind="role" status={u.role} />
			<span class="w-full font-mono text-xs text-muted-foreground">{u.id}</span>
		{/snippet}
		{#snippet actions()}<CourtActions user={u} />{/snippet}
	</PageHeader>

	<section class="mb-6 grid grid-cols-2 gap-3 md:grid-cols-4" aria-label="At a glance">
		{#each [{ label: "Decrees", value: count(u.decrees), sub: u.failedDecrees ? `${count(u.failedDecrees)} failed (${Math.round((u.failedDecrees / u.decrees) * 100)}%)` : "none failed", bad: u.failedDecrees > 0 }, { label: "Spend", value: usd(u.spend), sub: "their decrees and tasks", bad: false }, { label: "Active tasks", value: count(u.activeTasks), sub: `${u.tasks.length} in all`, bad: false }] as stat (stat.label)}
			<div class="grid gap-0.5 rounded-xl bg-card px-4 py-3 ring-1 ring-foreground/10">
				<span class="text-xs text-muted-foreground">{stat.label}</span>
				<span class="text-xl font-semibold tabular-nums">{stat.value}</span>
				<span class={["text-xs", stat.bad ? "text-red-600 dark:text-red-400" : "text-muted-foreground"]}>{stat.sub}</span>
			</div>
		{/each}
		<div class="grid gap-0.5 rounded-xl bg-card px-4 py-3 ring-1 ring-foreground/10">
			<span class="text-xs text-muted-foreground">Last seen</span>
			<span class="text-xl font-semibold"><RelativeTime at={u.lastSeen} /></span>
			<span class="text-xs text-muted-foreground">{u.role === "courtier" && u.courtSince ? "in the court since" : "writing to Herald"}{#if u.role === "courtier" && u.courtSince}&nbsp;<RelativeTime at={u.courtSince} />{/if}</span>
		</div>
	</section>

	<Tabs.Root value="timeline" class="min-w-0">
		<Tabs.List>
			<Tabs.Trigger value="timeline">Conversation</Tabs.Trigger>
			<Tabs.Trigger value="tasks">Tasks <span class="text-muted-foreground tabular-nums">{u.tasks.length}</span></Tabs.Trigger>
			<Tabs.Trigger value="orders">Orders <span class="text-muted-foreground tabular-nums">{u.orders.length}</span></Tabs.Trigger>
			<Tabs.Trigger value="spend">Spend</Tabs.Trigger>
		</Tabs.List>
		<Tabs.Content value="timeline" class="min-w-0 pt-4">{#if history}<TimelineList {history} counts={u.historyCounts} more={next !== null} loading={loadingOlder} onolder={loadOlder} />{/if}</Tabs.Content>
		<Tabs.Content value="tasks" class="pt-4">
			<DataTable label="their tasks" data={u.tasks} columns={taskColumns({ owner: false, rows: u.tasks })} href={(t) => `/tasks/${t.id}`} empty="No tasks.">
				{#snippet card(task)}<TaskRow {task} owner={false} />{/snippet}
			</DataTable>
		</Tabs.Content>
		<Tabs.Content value="orders" class="pt-4">
			<DataTable label="their orders" data={u.orders} columns={orderColumns} href={(o) => `/orders/${o.name}`} empty="No orders." />
		</Tabs.Content>
		<Tabs.Content value="spend" class="pt-4">
			<Card.Root>
				<Card.Header><Card.Title>Spend per day</Card.Title><Card.Description>The last 30 days: their decrees and their tasks' ctx.ai calls</Card.Description></Card.Header>
				<Card.Content><SpendChart days={u.spendByDay} range={lastDays(30)} /></Card.Content>
			</Card.Root>
		</Tabs.Content>
	</Tabs.Root>
{/if}
