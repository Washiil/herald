<script lang="ts">
	import type { TaskSummary } from "$api";
	import { TASK_STATE_HINT, taskState } from "#lib/badges.ts";
	import RelativeTime from "#lib/components/relative-time.svelte";
	import StatusBadge from "#lib/components/status-badge.svelte";

	/** A task as one compact item (a phone's list): what it does, then its state, id, owner, runs and last run, and its error. */
	let { task, owner = true }: { task: TaskSummary; owner?: boolean } = $props();
	const doing = $derived(taskState(task));
</script>

<div class="grid min-w-0 gap-1">
	<span class="line-clamp-2 text-sm wrap-anywhere">{task.description}</span>
	<span class="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-muted-foreground">
		<StatusBadge kind="taskState" status={doing} title={TASK_STATE_HINT[doing]} />
		<span class="font-mono">{task.id}</span>
		{#if owner}<span>· {task.owner.name ?? task.owner.id}</span>{/if}
		<span>· {task.runs} run{task.runs === 1 ? "" : "s"}</span>
		{#if task.last_run_at}<span>· last <RelativeTime at={task.last_run_at} /></span>{/if}
	</span>
	{#if task.last_error}<span class={["line-clamp-2 text-xs", task.status === "active" ? "text-destructive" : "text-muted-foreground"]}>{task.last_error}</span>{/if}
</div>
