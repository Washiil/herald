<script lang="ts">
	import type { TaskDetail } from "$api";
	import { TASK_STATE_HINT, taskState } from "#lib/badges.ts";
	import RelativeTime from "#lib/components/relative-time.svelte";
	import { stamp } from "#lib/format.ts";

	/** How a task has been doing: its runs, whether it's failing, when it ran, started and ended, and its last error. */
	let { task }: { task: TaskDetail } = $props();
	const stats = $derived([
		{ label: "Runs", value: String(task.runs) },
		{ label: "Failing", value: task.failures ? `${task.failures}× in a row` : "no", bad: !!task.failures },
		{ label: "Last run", value: task.last_run_at ? stamp(task.last_run_at) : "never" },
	]);
</script>

<div class="grid gap-4">
	<!-- Tiles as wide as their words, sharing what's left: in a narrow pane a whole tile wraps, never its value. -->
	<div class="flex flex-wrap gap-2">
		{#each stats as stat (stat.label)}
			<div class="grid flex-1 gap-0.5 rounded-lg bg-muted/50 px-2.5 py-2 whitespace-nowrap">
				<span class="text-xs text-muted-foreground">{stat.label}</span>
				<span class={["font-medium tabular-nums", stat.bad && "text-red-600 dark:text-red-400"]}>{stat.value}</span>
			</div>
		{/each}
	</div>
	<p class="text-xs text-muted-foreground">{TASK_STATE_HINT[taskState(task)]}</p>
	<dl class="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
		<dt class="text-muted-foreground">Created</dt>
		<dd><RelativeTime at={task.created_at} /></dd>
		{#if task.ended_at}
			<dt class="text-muted-foreground">Ended</dt>
			<dd><RelativeTime at={task.ended_at} /></dd>
		{/if}
	</dl>
	{#if task.last_error}
		<div class="grid gap-1 rounded-lg border border-red-500/25 bg-red-500/5 p-3">
			<span class="text-xs font-medium text-red-700 dark:text-red-300">Last error</span>
			<pre class="text-xs whitespace-pre-wrap wrap-anywhere text-red-700 dark:text-red-300">{task.last_error}</pre>
		</div>
	{/if}
</div>
