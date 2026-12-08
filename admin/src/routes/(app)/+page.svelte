<script lang="ts">
	import { createQuery } from "@tanstack/svelte-query";
	import ActivityFeed from "#lib/components/activity-feed.svelte";
	import KpiCard from "#lib/components/kpi-card.svelte";
	import SpendChart from "#lib/components/spend-chart.svelte";
	import * as Card from "#lib/components/ui/card/index.js";
	import { Skeleton } from "#lib/components/ui/skeleton/index.js";
	import { bytes, count, duration, usd } from "#lib/format.ts";
	import { queries } from "#lib/queries.ts";

	const overview = createQuery(() => queries.overview());
	const o = $derived(overview.data);

	const kpis = $derived([
		{ label: "Spend today", value: o && usd(o.spend.today.cost), hint: o && `${count(o.spend.today.calls)} Claude calls` },
		{ label: "Last 7 days", value: o && usd(o.spend.lastSevenDays.cost) },
		{ label: "All time", value: o && usd(o.spend.allTime.cost) },
		{ label: "Decrees today", value: o && count(o.decreesToday) },
		{ label: "Active tasks", value: o && count(o.activeTasks), hint: o?.failingTasks ? `${o.failingTasks} failing` : undefined },
		{ label: "Gateway ping", value: o && (o.health.pingMs < 0 ? "—" : `${o.health.pingMs} ms`), hint: o && (o.health.ready ? `in ${o.health.guilds} server(s)` : "not connected") },
		{ label: "Uptime", value: o && duration(o.health.uptimeSeconds) },
		{ label: "Memory", value: o && bytes(o.health.memoryBytes) },
	]);
</script>

{#if overview.isError}
	<p class="mb-4 text-sm text-destructive" role="alert">Couldn't load the overview: {overview.error.message}</p>
{/if}

<div class="grid gap-4">
	<section class="grid grid-cols-2 gap-4 lg:grid-cols-4" aria-label="Key figures">
		{#each kpis as kpi (kpi.label)}
			<KpiCard {...kpi} />
		{/each}
	</section>
	<div class="grid gap-4 lg:grid-cols-5">
		<Card.Root class="lg:col-span-3">
			<Card.Header>
				<Card.Title>Spend, last 30 days</Card.Title>
				<Card.Description>Estimated from token counts, by source</Card.Description>
			</Card.Header>
			<Card.Content>
				{#if o}<SpendChart days={o.spendByDay} />{:else}<Skeleton class="h-60 w-full" />{/if}
			</Card.Content>
		</Card.Root>
		<Card.Root class="lg:col-span-2">
			<Card.Header>
				<Card.Title>Live activity</Card.Title>
				<Card.Description>Decrees, tasks, messages and spend as they happen</Card.Description>
			</Card.Header>
			<Card.Content><ActivityFeed /></Card.Content>
		</Card.Root>
	</div>
</div>
