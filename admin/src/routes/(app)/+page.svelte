<script lang="ts">
	import CircleAlert from "@lucide/svelte/icons/circle-alert";
	import CircleCheck from "@lucide/svelte/icons/circle-check";
	import CircleDollarSign from "@lucide/svelte/icons/circle-dollar-sign";
	import Cpu from "@lucide/svelte/icons/cpu";
	import Gavel from "@lucide/svelte/icons/gavel";
	import ListChecks from "@lucide/svelte/icons/list-checks";
	import { createQuery } from "@tanstack/svelte-query";
	import ActivityFeed from "#lib/components/activity-feed.svelte";
	import DecreeRow from "#lib/components/decree-row.svelte";
	import PageHeader from "#lib/components/page-header.svelte";
	import SpendChart from "#lib/components/spend-chart.svelte";
	import StatCard from "#lib/components/stat-card.svelte";
	import StatusBadge from "#lib/components/status-badge.svelte";
	import * as Card from "#lib/components/ui/card/index.js";
	import { Skeleton } from "#lib/components/ui/skeleton/index.js";
	import * as Tooltip from "#lib/components/ui/tooltip/index.js";
	import UserCell from "#lib/components/user-cell.svelte";
	import ArrowRight from "@lucide/svelte/icons/arrow-right";
	import { change, lastDays, shortDay } from "#lib/days.ts";
	import { bytes, count, duration, greeting, modelName, usd } from "#lib/format.ts";
	import { live } from "#lib/live.svelte.ts";
	import { queries } from "#lib/queries.ts";
	import { session } from "#lib/session.ts";
	import { TONE_BADGE, TONE_DOT } from "#lib/tones.ts";

	const overview = createQuery(() => queries.overview());
	const o = $derived(overview.data);

	const CHART = lastDays(30);
	const TREND = lastDays(14);
	/** A figure for each of the trend's days, from rows that leave out days without any. */
	function trend<T extends { day: string }>(rows: T[] | undefined, value: (row: T) => number): number[] | undefined {
		if (!rows) return undefined;
		const byDay = new Map<string, number>();
		for (const row of rows) byDay.set(row.day, (byDay.get(row.day) ?? 0) + value(row));
		return TREND.map((day) => byDay.get(day) ?? 0);
	}

	const failed = $derived(o?.decrees.lastDay.failed ?? 0);
	const failing = $derived(o?.failingTasks.length ?? 0);
	/** Every failure of the last day and every failing task; the card lists the latest few of the failures. */
	const attention = $derived((o?.decrees.lastDay.failed ?? 0) + failing);
	const unlisted = $derived(o ? o.decrees.lastDay.failed - o.failedDecrees.length : 0);
	/** The busiest person's decrees, so the bars beside each are in proportion. */
	const busiest = $derived(Math.max(1, ...(o?.activeUsers.map((u) => u.decrees) ?? [])));
	/** The chart's 30 days in two figures: the total, and the day that cost most. */
	const month = $derived.by(() => {
		if (!o) return null;
		const byDay = new Map<string, number>();
		for (const d of o.spendByDay) byDay.set(d.day, (byDay.get(d.day) ?? 0) + d.cost);
		const total = [...byDay.values()].reduce((a, b) => a + b, 0);
		const [day, cost] = [...byDay].toSorted((a, b) => b[1] - a[1])[0] ?? [];
		return { total, peak: day ? { day, cost: cost! } : null };
	});
	const firstName = $derived(session.user?.name.split(/[\s_.]/)[0]);
</script>

{#snippet viewAll(href: string, label: string)}
	<a {href} class="inline-flex shrink-0 items-center gap-1 text-xs font-medium whitespace-nowrap text-primary hover:underline">{label} <ArrowRight class="size-3.5" /></a>
{/snippet}

<PageHeader title={`${greeting()}${firstName ? `, ${firstName}` : ""}.`} description="Here's how Herald is doing.">
	{#snippet actions()}
		{#if o}
			<Tooltip.Root>
				<Tooltip.Trigger>
					{#snippet child({ props })}
						<span {...props} class={["inline-flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-xs font-medium", TONE_BADGE[o.health.ready ? "success" : "danger"]]}>
							<span class={["size-1.5 rounded-full", TONE_DOT[o.health.ready ? "success" : "danger"]]}></span>
							{o.health.ready ? "Online" : "Not connected"}
							{#if o.health.pingMs >= 0}<span class="opacity-70">· {o.health.pingMs} ms</span>{/if}
						</span>
					{/snippet}
				</Tooltip.Trigger>
				<Tooltip.Content>
					Up {duration(o.health.uptimeSeconds)} · {bytes(o.health.memoryBytes)} memory · in {count(o.health.guilds)} server{o.health.guilds === 1 ? "" : "s"}
				</Tooltip.Content>
			</Tooltip.Root>
			<a
				href="/settings#model"
				class="inline-flex h-7 items-center gap-1.5 rounded-full border bg-card px-2.5 text-xs font-medium hover:bg-accent"
				title="The model decrees use. Change it in Settings."
			>
				<Cpu class="size-3.5 text-primary" />
				{modelName(o.model.model)} <span class="text-muted-foreground">· {o.model.effort}</span>
			</a>
		{/if}
	{/snippet}
</PageHeader>

{#if overview.isError}
	<p class="mb-4 text-sm text-destructive" role="alert">Couldn't load the overview: {overview.error.message}</p>
{/if}

<div class="grid gap-4 md:gap-6">
	<section class="grid gap-4 sm:grid-cols-2 xl:grid-cols-4" aria-label="Key figures">
		<StatCard
			label="Spend, last 7 days"
			icon={CircleDollarSign}
			value={o && usd(o.spend.lastSevenDays.cost)}
			change={o && change(o.spend.lastSevenDays.cost, o.spend.previousSevenDays.cost)}
			since="the week before"
			trend={trend(o?.spendByDay, (d) => d.cost)}
			href="/usage"
		>
			{#snippet hint()}{o ? `${usd(o.spend.today.cost)} today · ${usd(o.spend.allTime.cost)} all time` : "…"}{/snippet}
		</StatCard>
		<StatCard
			label="Decrees, last 24 hours"
			icon={Gavel}
			tone="info"
			value={o && count(o.decrees.lastDay.decrees)}
			change={o && change(o.decrees.lastDay.decrees, o.decrees.dayBefore.decrees)}
			since="the day before"
			trend={trend(o?.decreesByDay, (d) => d.decrees)}
			href="/decrees"
		>
			{#snippet hint()}{o ? `${count(o.decrees.dayBefore.decrees)} the day before` : "…"}{/snippet}
		</StatCard>
		<StatCard
			label="Active tasks"
			icon={ListChecks}
			tone={failing ? "danger" : o?.dormantTasks ? "warning" : "gold"}
			value={o && count(o.activeTasks)}
			href="/tasks"
		>
			{#snippet hint()}
				{#if !o}
					…
				{:else if !o.activeTasks}
					None active
				{:else}
					{count(o.activeTasks - o.dormantTasks)} running
					{#if failing}· <span class="text-red-600 dark:text-red-400">{failing} failing</span>{/if}
					{#if o.dormantTasks}· <span class="text-amber-700 dark:text-amber-400" title="Active but not running, e.g. Herald started in safe mode">{o.dormantTasks} dormant</span>{/if}
				{/if}
			{/snippet}
		</StatCard>
		<StatCard
			label="Failed, last 24 hours"
			icon={CircleAlert}
			tone={failed ? "danger" : "success"}
			valueTone={failed ? "danger" : undefined}
			value={o && count(failed)}
			trend={trend(o?.decreesByDay, (d) => d.failed)}
			href="/decrees?status=error"
		>
			{#snippet hint()}
				{#if !o}…{:else if o.decrees.lastDay.decrees}{Math.round((failed / o.decrees.lastDay.decrees) * 100)}% of decrees{:else}No decrees{/if}
			{/snippet}
		</StatCard>
	</section>

	<div class="grid gap-4 md:gap-6 xl:grid-cols-3">
		<Card.Root class="xl:col-span-2">
			<Card.Header>
				<Card.Title>Spend per day</Card.Title>
				<Card.Description>The last 30 days, by what called Claude</Card.Description>
				<Card.Action>{@render viewAll("/usage", "Usage")}</Card.Action>
			</Card.Header>
			<Card.Content class="flex flex-1 flex-col">
				{#if o}<SpendChart days={o.spendByDay} range={CHART} class="min-h-60 flex-1" />{:else}<Skeleton class="h-60 w-full" />{/if}
			</Card.Content>
			{#if o && month}
				<Card.Footer class="flex flex-wrap gap-x-6 gap-y-1 text-xs text-muted-foreground">
					<span>30 days: <span class="font-medium text-foreground tabular-nums">{usd(month.total)}</span></span>
					{#if month.peak}<span>Busiest: <span class="font-medium text-foreground">{shortDay(month.peak.day)}</span>, {usd(month.peak.cost)}</span>{/if}
				</Card.Footer>
			{/if}
		</Card.Root>

		<Card.Root>
			<Card.Header>
				<Card.Title class="flex items-center gap-2">
					Needs attention
					{#if attention}<span class={["rounded-full border px-1.5 text-xs tabular-nums", TONE_BADGE.danger]}>{attention}</span>{/if}
				</Card.Title>
				<Card.Description>Failures in the last 24 hours, and tasks that keep failing</Card.Description>
				{#if attention}<Card.Action>{@render viewAll("/decrees?status=error", "All failures")}</Card.Action>{/if}
			</Card.Header>
			<Card.Content class="grid gap-1">
				{#if !o}
					<Skeleton class="h-40 w-full" />
				{:else if !attention}
					<div class="flex flex-col items-center gap-2 py-8 text-center text-sm text-muted-foreground">
						<CircleCheck class="size-8 text-emerald-500" />
						Nothing failed lately.
					</div>
				{:else}
					{#each o.failingTasks as task (task.id)}
						<a href={`/tasks/${task.id}`} class="-mx-2 grid gap-0.5 rounded-md px-2 py-1.5 hover:bg-accent/60">
							<span class="flex items-center gap-2 text-sm">
								<StatusBadge kind="task" status="error" />
								<span class="truncate font-medium">{task.description}</span>
							</span>
							<span class="truncate text-xs text-red-600 dark:text-red-400">{task.failures}× in a row{task.last_error ? `: ${task.last_error}` : ""}</span>
						</a>
					{/each}
					{#each o.failedDecrees as decree (decree.id)}
						<DecreeRow {decree} compact />
					{/each}
					{#if unlisted > 0}
						<a href="/decrees?status=error" class="-mx-2 rounded-md px-2 py-2 text-xs font-medium text-primary hover:bg-accent/60">
							and {unlisted} more failure{unlisted === 1 ? "" : "s"} in the last 24 hours →
						</a>
					{/if}
				{/if}
			</Card.Content>
		</Card.Root>
	</div>

	<div class="grid gap-4 md:gap-6 xl:grid-cols-3">
		<Card.Root class="xl:col-span-2">
			<Card.Header>
				<Card.Title>Recent decrees</Card.Title>
				<Card.Description>The latest few, whoever gave them</Card.Description>
				<Card.Action>{@render viewAll("/decrees", "All decrees")}</Card.Action>
			</Card.Header>
			<Card.Content class="grid gap-1">
				{#if !o}
					<Skeleton class="h-48 w-full" />
				{:else}
					{#each o.recentDecrees as decree (decree.id)}
						<DecreeRow {decree} />
					{:else}
						<p class="py-8 text-center text-sm text-muted-foreground">No decrees yet.</p>
					{/each}
				{/if}
			</Card.Content>
		</Card.Root>

		<Card.Root>
			<Card.Header>
				<Card.Title>Most active</Card.Title>
				<Card.Description>Decrees given in the last 7 days</Card.Description>
				<Card.Action>{@render viewAll("/users", "All users")}</Card.Action>
			</Card.Header>
			<Card.Content>
				{#if !o}
					<Skeleton class="h-48 w-full" />
				{:else}
					<ol class="grid gap-3">
						{#each o.activeUsers as user (user.userId)}
							<li class="grid gap-1.5">
								<div class="flex items-center justify-between gap-2 text-sm">
									<UserCell id={user.userId} name={user.name} avatar={user.avatar} />
									<span class="shrink-0 text-xs text-muted-foreground tabular-nums">{count(user.decrees)} · {usd(user.spend)}</span>
								</div>
								<div class="h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden="true">
									<div class="h-full rounded-full bg-primary/70" style={`width: ${(user.decrees / busiest) * 100}%`}></div>
								</div>
							</li>
						{:else}
							<li class="py-8 text-center text-sm text-muted-foreground">Nobody gave a decree this week.</li>
						{/each}
					</ol>
				{/if}
			</Card.Content>
		</Card.Root>
	</div>

	{#if live.activity.length}
		<Card.Root>
			<Card.Header>
				<Card.Title>Live activity</Card.Title>
				<Card.Description>Decrees, tasks, messages and spend as they happen</Card.Description>
			</Card.Header>
			<Card.Content><ActivityFeed /></Card.Content>
		</Card.Root>
	{/if}
</div>
