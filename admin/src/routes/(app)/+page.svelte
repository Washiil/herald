<script lang="ts">
	import CircleCheck from "@lucide/svelte/icons/circle-check";
	import Plus from "@lucide/svelte/icons/plus";
	import { createQuery } from "@tanstack/svelte-query";
	import ActivityFeed from "#lib/components/activity-feed.svelte";
	import DayBars from "#lib/components/day-bars.svelte";
	import DecreeRow from "#lib/components/decree-row.svelte";
	import LiveTaskCard from "#lib/components/live-task-card.svelte";
	import MonarchOnly from "#lib/components/monarch-only.svelte";
	import PageHeader from "#lib/components/page-header.svelte";
	import Panel from "#lib/components/panel.svelte";
	import SectionHeading from "#lib/components/section-heading.svelte";
	import StatCard from "#lib/components/stat-card.svelte";
	import StatRow from "#lib/components/stat-row.svelte";
	import { Button } from "#lib/components/ui/button/index.js";
	import { Skeleton } from "#lib/components/ui/skeleton/index.js";
	import UserCell from "#lib/components/user-cell.svelte";
	import { change, lastDays } from "#lib/days.ts";
	import { bytes, count, duration, greeting, modelName, usd } from "#lib/format.ts";
	import { live } from "#lib/live.svelte.ts";
	import { effortPhrase } from "#lib/models.ts";
	import { queries } from "#lib/queries.ts";
	import { session } from "#lib/session.ts";
	import { liveCounts, liveOrder } from "#lib/tasks.ts";
	import { TONE_BADGE, TONE_DOT, TONE_TEXT } from "#lib/tones.ts";

	const overview = createQuery(() => queries.overview());
	const o = $derived(overview.data);
	/** The monarch's latest Studio session, for "Open Studio" to pick up. */
	const sessions = createQuery(() => ({ ...queries.studioSessions(), enabled: session.isMonarch }));
	const latest = $derived(sessions.data?.[0]);

	const CHART = lastDays(30);
	const TODAY = CHART.at(-1)!;
	const TREND = lastDays(14);
	/** How many live tasks the overview shows; the rest are a click away. */
	const CARDS = 6;

	/** A figure for each of `days`, from rows that leave out days without any. */
	function perDay<T extends { day: string }>(rows: T[], value: (row: T) => number, days: string[]): number[] {
		const byDay = new Map<string, number>();
		for (const row of rows) byDay.set(row.day, (byDay.get(row.day) ?? 0) + value(row));
		return days.map((day) => byDay.get(day) ?? 0);
	}
	const trend = <T extends { day: string }>(rows: T[] | undefined, value: (row: T) => number) => rows && perDay(rows, value, TREND);

	const tasks = $derived(o && liveOrder(o.liveTasks));
	const counts = $derived(o && liveCounts(o.liveTasks));
	const failingTasks = $derived(tasks?.filter((t) => t.failures) ?? []);
	const failed = $derived(o?.decrees.lastDay.failed ?? 0);
	/** Every failure of the last day and every failing task; the panel lists the latest few of the failures. */
	const attention = $derived(failed + failingTasks.length);
	const unlisted = $derived(o ? failed - o.failedDecrees.length : 0);
	/** The busiest person's decrees, so the bars beside each are in proportion. */
	const busiest = $derived(Math.max(1, ...(o?.activeUsers.map((u) => u.decrees) ?? [])));
	const spend = $derived.by(() => {
		if (!o) return undefined;
		const costs = perDay(o.spendByDay, (d) => d.cost, CHART);
		return CHART.map((day, i) => ({ day, value: costs[i]! }));
	});
	const month = $derived(spend?.reduce((sum, d) => sum + d.value, 0));
	const firstName = $derived(session.user?.name.split(/[\s_.]/)[0]);
</script>

<PageHeader title={`${greeting()}${firstName ? `, ${firstName}` : ""}`}>
	{#snippet summary()}
		{#if o}
			<span title={`Ping ${o.health.pingMs} ms · ${bytes(o.health.memoryBytes)} memory`}>
				Herald is
				{#if o.health.ready}online in {count(o.health.guilds)} server{o.health.guilds === 1 ? "" : "s"}{:else}<span class={TONE_TEXT.danger}>not connected to Discord</span>{/if}
				· up {duration(o.health.uptimeSeconds)} ·
			</span>
			<a href="/settings#model" class="hover:text-foreground" title="The model decrees use. Change it in Settings.">{modelName(o.model.model)} · {effortPhrase(o.model.effort)} effort</a>
		{:else}
			<Skeleton class="inline-block h-4 w-72 align-middle" />
		{/if}
	{/snippet}
	{#snippet actions()}
		<MonarchOnly>
			<Button variant="outline" href={latest ? `/studio/${latest.id}` : "/studio"} title={latest ? `Pick up "${latest.title || "Untitled task"}"` : "Build a task with Claude"}>Open Studio</Button>
			<Button href="/studio" title="Write a task with Claude in the Studio"><Plus /> New task</Button>
		</MonarchOnly>
	{/snippet}
</PageHeader>

{#if overview.isError}
	<p class="mb-4 text-destructive" role="alert">Couldn't load the overview: {overview.error.message}</p>
{/if}

<div class="grid gap-7">
	<StatRow label="Key figures">
		<StatCard
			label="Spend · 7 days"
			value={o && usd(o.spend.lastSevenDays.cost)}
			change={o && change(o.spend.lastSevenDays.cost, o.spend.previousSevenDays.cost)}
			since="the week before"
			trend={trend(o?.spendByDay, (d) => d.cost)}
			href="/usage"
		/>
		<StatCard
			label="Decrees · 24 hours"
			value={o && count(o.decrees.lastDay.decrees)}
			change={o && change(o.decrees.lastDay.decrees, o.decrees.dayBefore.decrees)}
			since="the day before"
			trend={trend(o?.decreesByDay, (d) => d.decrees)}
			href="/decrees"
		/>
		<StatCard label="Live tasks" value={tasks && count(tasks.length)} href="/tasks">
			{#snippet hint()}
				{#if !counts}
					…
				{:else if !tasks?.length}
					None active
				{:else}
					{count(counts.running)} running
					{#if counts.failing}· <span class={TONE_TEXT.danger}>{counts.failing} failing</span>{/if}
					{#if counts.dormant}· <span class={TONE_TEXT.warning} title="Active but not running, e.g. Herald started in safe mode">{counts.dormant} dormant</span>{/if}
				{/if}
			{/snippet}
		</StatCard>
		<StatCard label="Failed · 24 hours" valueTone={failed ? "danger" : undefined} value={o && count(failed)} trend={trend(o?.decreesByDay, (d) => d.failed)} href="/decrees?status=error">
			{#snippet hint()}
				{#if !o}…{:else if o.decrees.lastDay.decrees}{Math.round((failed / o.decrees.lastDay.decrees) * 100)}% of decrees{:else}No decrees{/if}
			{/snippet}
		</StatCard>
	</StatRow>

	<section class="grid gap-3" aria-label="Live tasks">
		<SectionHeading title="Live tasks" count={tasks?.length} link={{ href: "/tasks", label: tasks && tasks.length > CARDS ? `All ${tasks.length}` : "All tasks" }} />
		{#if !tasks}
			<div class="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{#each { length: 3 }, i (i)}<Skeleton class="h-[5.5rem] rounded-lg" />{/each}</div>
		{:else if tasks.length}
			<div class="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
				{#each tasks.slice(0, CARDS) as task (task.id)}<LiveTaskCard {task} />{/each}
			</div>
		{:else}
			<div class="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-dashed px-4 py-5 text-muted-foreground">
				No task is running. A decree that keeps going (a listener or a timer) shows up here.
				<MonarchOnly><Button variant="outline" size="sm" href="/studio"><Plus /> New task</Button></MonarchOnly>
			</div>
		{/if}
	</section>

	<!-- Each panel as tall as its own content: a long list of failures doesn't stretch the chart beside it. -->
	<div class="grid gap-3 xl:grid-cols-3 xl:items-start">
		<Panel title="Spend per day" meta={month === undefined ? undefined : `30 days · ${usd(month)}`} link={{ href: "/usage", label: "Usage" }} class="xl:col-span-2">
			<div class="p-4">
				{#if !spend}
					<Skeleton class="h-52 w-full" />
				{:else if month}
					<DayBars days={spend} highlight={TODAY} format={usd} label="Spend per day over the last 30 days" />
				{:else}
					<p class="py-16 text-center text-muted-foreground">Nothing spent in the last 30 days.</p>
				{/if}
			</div>
		</Panel>

		<Panel title="Needs attention" link={attention ? { href: "/decrees?status=error", label: "All failures" } : undefined}>
			{#snippet extra()}
				{#if attention}<span class={["rounded-sm border px-1.5 text-[11px] tabular-nums", TONE_BADGE.danger]}>{attention}</span>{/if}
			{/snippet}
			{#if !o}
				<div class="p-4"><Skeleton class="h-40 w-full" /></div>
			{:else if !attention}
				<div class="flex flex-1 flex-col items-center justify-center gap-2 px-4 py-10 text-center text-muted-foreground">
					<CircleCheck class="size-5 text-faint" />
					Nothing failed lately.
				</div>
			{:else}
				<ul class="divide-y">
					{#each failingTasks as task (task.id)}
						<li>
							<a href={`/tasks/${task.id}`} class="flex min-w-0 gap-3 px-4 py-2.5 transition-colors hover:bg-muted/50">
								<span class={["mt-2 size-1.5 shrink-0 rounded-full", TONE_DOT.danger]}></span>
								<span class="grid min-w-0 gap-0.5">
									<span class="truncate font-medium">{task.description}</span>
									<span class="truncate text-xs text-destructive">{task.failures}× in a row{task.last_error ? `: ${task.last_error}` : ""}</span>
								</span>
							</a>
						</li>
					{/each}
					{#each o.failedDecrees as decree (decree.id)}<li><DecreeRow {decree} failure /></li>{/each}
					{#if unlisted > 0}
						<li>
							<a href="/decrees?status=error" class="block px-4 py-2.5 text-xs text-muted-foreground transition-colors hover:bg-muted/50 hover:text-foreground">
								and {unlisted} more failure{unlisted === 1 ? "" : "s"} in the last 24 hours →
							</a>
						</li>
					{/if}
				</ul>
			{/if}
		</Panel>
	</div>

	<div class="grid gap-3 xl:grid-cols-3">
		<Panel title="Recent decrees" link={{ href: "/decrees", label: "All decrees" }} class="xl:col-span-2">
			{#if !o}
				<div class="p-4"><Skeleton class="h-48 w-full" /></div>
			{:else}
				<ul class="divide-y">
					{#each o.recentDecrees as decree (decree.id)}
						<li><DecreeRow {decree} /></li>
					{:else}
						<li class="px-4 py-10 text-center text-muted-foreground">No decrees yet.</li>
					{/each}
				</ul>
			{/if}
		</Panel>

		<Panel title="Most active" meta="7 days" link={{ href: "/users", label: "Users" }}>
			{#if !o}
				<div class="p-4"><Skeleton class="h-48 w-full" /></div>
			{:else}
				<ol class="grid gap-3.5 p-4">
					{#each o.activeUsers as user (user.userId)}
						<li class="grid gap-1.5">
							<div class="flex items-center justify-between gap-2">
								<UserCell id={user.userId} name={user.name} avatar={user.avatar} />
								<span class="shrink-0 text-xs text-muted-foreground tabular-nums">{count(user.decrees)} · {usd(user.spend)}</span>
							</div>
							<div class="h-1 overflow-hidden rounded-full bg-muted" aria-hidden="true">
								<div class="h-full rounded-full bg-foreground/50" style={`width: ${(user.decrees / busiest) * 100}%`}></div>
							</div>
						</li>
					{:else}
						<li class="py-8 text-center text-muted-foreground">Nobody gave a decree this week.</li>
					{/each}
				</ol>
			{/if}
		</Panel>
	</div>

	{#if live.activity.length}
		<Panel title="Live activity" meta="decrees, tasks, messages and spend as they happen">
			<div class="p-4"><ActivityFeed /></div>
		</Panel>
	{/if}
</div>
