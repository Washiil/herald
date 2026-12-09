<script lang="ts">
	import Plus from "@lucide/svelte/icons/plus";
	import { createQuery } from "@tanstack/svelte-query";
	import { taskState } from "#lib/badges.ts";
	import { taskColumns } from "#lib/columns.ts";
	import LoadError from "#lib/components/load-error.svelte";
	import DataTable from "#lib/components/data-table.svelte";
	import LiveTaskCard from "#lib/components/live-task-card.svelte";
	import MonarchOnly from "#lib/components/monarch-only.svelte";
	import PageHeader from "#lib/components/page-header.svelte";
	import SectionHeading from "#lib/components/section-heading.svelte";
	import Segmented from "#lib/components/segmented.svelte";
	import TaskActions from "#lib/components/task-actions.svelte";
	import TaskRow from "#lib/components/task-row.svelte";
	import { Button } from "#lib/components/ui/button/index.js";
	import { Skeleton } from "#lib/components/ui/skeleton/index.js";
	import { queries } from "#lib/queries.ts";
	import { isLive, LIVE_STATES, type LiveState, liveCounts, liveOrder } from "#lib/tasks.ts";

	/** Active tasks as cards, filtered by state; the ones that ended this week in a table under them. */
	const tasks = createQuery(() => queries.tasks());
	const live = $derived(tasks.data && liveOrder(tasks.data.filter((t) => isLive(taskState(t)))));
	const ended = $derived(tasks.data?.filter((t) => !isLive(taskState(t))));
	const counts = $derived(live && liveCounts(live));

	const LABELS: Record<LiveState, string> = { running: "Running", failing: "Failing", dormant: "Dormant" };
	let show = $state<LiveState | "all">("all");
	const shown = $derived(live?.filter((t) => show === "all" || taskState(t) === show));
	/** All, then each state that has tasks in it (and the one chosen, so it can be seen to have emptied). */
	const options = $derived([
		{ value: "all" as const, label: "All", count: live?.length },
		...LIVE_STATES.filter((s) => counts?.[s] || s === show).map((s) => ({ value: s, label: LABELS[s], count: counts?.[s] })),
	]);
	const columns = $derived(taskColumns({ rows: ended }));
</script>

<PageHeader>
	{#snippet actions()}
		<MonarchOnly><Button href="/studio" title="Write a task with Claude in the Studio"><Plus /> New task</Button></MonarchOnly>
	{/snippet}
</PageHeader>

{#if tasks.isError}<LoadError what="the tasks" error={tasks.error} retry={tasks.refetch} class="mb-6" />{/if}

<div class="grid gap-8">
	<section class="grid gap-3" aria-label="Live tasks">
		<SectionHeading title="Live" count={live?.length}>
			{#if live?.length}<Segmented label="Show" bind:value={show} {options} />{/if}
		</SectionHeading>
		{#if tasks.isError}
			<!-- (Why is said once, at the top of the page.) -->
		{:else if !shown}
			<div class="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{#each { length: 3 }, i (i)}<Skeleton class="h-[5.5rem] rounded-lg" />{/each}</div>
		{:else if shown.length}
			<div class="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
				{#each shown as task (task.id)}
					<LiveTaskCard {task}>
						{#snippet actions()}<TaskActions {task} />{/snippet}
					</LiveTaskCard>
				{/each}
			</div>
		{:else}
			<p class="rounded-lg border border-dashed px-4 py-5 text-muted-foreground">
				{live?.length ? `No ${LABELS[show as LiveState].toLowerCase()} tasks now.` : "No task is running. A decree that keeps going (a listener or a timer) shows up here."}
			</p>
		{/if}
	</section>

	<section class="grid gap-3" aria-label="Tasks that ended this week">
		<SectionHeading title="Ended this week" count={ended?.length} />
		{#if ended && !ended.length}
			<p class="rounded-lg border border-dashed px-4 py-5 text-muted-foreground">None ended this week.</p>
		{:else}
			<DataTable label="tasks that ended this week" data={ended} {columns} filterable href={(t) => `/tasks/${t.id}`}>
				{#snippet card(task)}<TaskRow {task} />{/snippet}
			</DataTable>
		{/if}
	</section>
</div>
