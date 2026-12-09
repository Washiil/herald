<script lang="ts">
	import Plus from "@lucide/svelte/icons/plus";
	import { createQuery } from "@tanstack/svelte-query";
	import type { TaskSummary } from "$api";
	import { type TaskState, taskState } from "#lib/badges.ts";
	import { taskColumns } from "#lib/columns.ts";
	import DataTable from "#lib/components/data-table.svelte";
	import MonarchOnly from "#lib/components/monarch-only.svelte";
	import PageHeader from "#lib/components/page-header.svelte";
	import Segmented from "#lib/components/segmented.svelte";
	import TaskActions from "#lib/components/task-actions.svelte";
	import TaskRow from "#lib/components/task-row.svelte";
	import { Button } from "#lib/components/ui/button/index.js";
	import { renderComponent } from "#lib/components/ui/data-table/index.js";
	import { queries } from "#lib/queries.ts";

	const tasks = createQuery(() => queries.tasks());
	const actions = { id: "actions", header: "", cell: ({ row }: { row: { original: TaskSummary } }) => renderComponent(TaskActions, { task: row.original }) };

	/** Which tasks each filter shows. */
	const SHOWS = {
		all: { label: "All", keep: () => true },
		running: { label: "Running", keep: (s: TaskState) => s === "running" },
		failing: { label: "Failing", keep: (s: TaskState) => s === "failing" },
		dormant: { label: "Dormant", keep: (s: TaskState) => s === "dormant" },
		ended: { label: "Ended this week", keep: (s: TaskState) => s === "done" || s === "cancelled" || s === "error" },
	} as const;
	type Show = keyof typeof SHOWS;
	let show = $state<Show>("all");
	const shown = $derived(tasks.data?.filter((t) => SHOWS[show].keep(taskState(t))));
	const columns = $derived(taskColumns({ actions, rows: shown }));
	const options = $derived(
		(Object.keys(SHOWS) as Show[])
			.map((value) => ({ value, label: SHOWS[value].label, count: tasks.data?.filter((t) => SHOWS[value].keep(taskState(t))).length }))
			.filter((o) => o.value === "all" || o.value === show || o.count),
	);
</script>

<PageHeader>
	{#snippet actions()}
		<MonarchOnly><Button href="/studio" title="Write a task with Claude in the Studio"><Plus /> New task</Button></MonarchOnly>
	{/snippet}
</PageHeader>

<DataTable label="tasks" data={shown} error={tasks.error} {columns} filterable href={(t) => `/tasks/${t.id}`} empty="No tasks are active, and none ended this week.">
	{#snippet toolbar()}<Segmented label="Show" bind:value={show} {options} />{/snippet}
	{#snippet card(task)}<TaskRow {task} />{/snippet}
</DataTable>
