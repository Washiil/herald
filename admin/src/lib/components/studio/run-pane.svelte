<script lang="ts">
	import Activity from "@lucide/svelte/icons/activity";
	import CircleAlert from "@lucide/svelte/icons/circle-alert";
	import type { TaskDetail } from "$api";
	import { taskState } from "#lib/badges.ts";
	import StatusBadge from "#lib/components/status-badge.svelte";
	import TaskDetails from "#lib/components/task-details.svelte";
	import { Skeleton } from "#lib/components/ui/skeleton/index.js";

	/**
	 * The task the Studio is working on, as it runs in Herald: nothing until it's started, or its status once it's linked.
	 * `failed` says why the linked task couldn't be loaded.
	 */
	let { linked, task, failed }: { linked: boolean; task: TaskDetail | undefined; failed?: string } = $props();

	/** What the pane says when it has no task to show. */
	const EMPTY = {
		unstarted: { icon: Activity, heading: "Not running yet", text: "Once the task is started, its runs, errors and log lines show up here as they happen." },
		failed: { icon: CircleAlert, heading: "Couldn't load the task" },
	};
	const empty = $derived(failed === undefined ? EMPTY.unstarted : { ...EMPTY.failed, text: failed });
</script>

<div class="min-h-0 flex-1 overflow-y-auto p-4">
	{#if task}
		<div class="grid gap-4">
			<div class="flex flex-wrap items-center gap-2 text-sm">
				<StatusBadge kind="taskState" status={taskState(task)} />
				<a class="font-mono text-xs text-muted-foreground hover:text-foreground hover:underline" href={`/tasks/${task.id}`}>Task {task.id}</a>
			</div>
			<TaskDetails {task} />
		</div>
	{:else if linked && failed === undefined}
		<Skeleton class="h-40 w-full" />
	{:else}
		<div class="flex h-full flex-col items-center justify-center gap-3 text-center">
			<span class="flex size-10 items-center justify-center rounded-2xl bg-muted text-muted-foreground"><empty.icon class="size-5" /></span>
			<div class="grid max-w-xs gap-1">
				<p class="font-medium">{empty.heading}</p>
				<p class="text-sm text-muted-foreground">{empty.text}</p>
			</div>
		</div>
	{/if}
</div>
