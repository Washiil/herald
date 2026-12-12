<script lang="ts">
	import type { TaskDetail } from "$api";
	import { TASK_STATE_HINT, taskState } from "#lib/badges.ts";
	import EntityLink from "#lib/components/entity-link.svelte";
	import RelativeTime from "#lib/components/relative-time.svelte";
	import StatusDot from "#lib/components/status-dot.svelte";
	import { stamp } from "#lib/format.ts";
	import { trigger } from "#lib/tasks.ts";

	/**
	 * How a task has been doing: its runs, whether it's failing, what sets it off (while it runs: the commands it claims, its
	 * listeners and timers), when it ran, started and ended, its last error, and the decrees it issued (ctx.decree), or why it
	 * may issue none.
	 */
	let { task }: { task: TaskDetail } = $props();
	const setOff = $derived(trigger(task.pulse));
	const stats = $derived([
		{ label: "Runs", value: String(task.runs) },
		{ label: "Failing", value: task.failures ? `${task.failures}× in a row` : "no", bad: !!task.failures },
		{ label: "Last run", value: task.last_run_at ? stamp(task.last_run_at) : "never" },
	]);
</script>

<section aria-label="Task details" class="mb-5 grid min-w-0 grid-cols-1 gap-3">
	<!-- Tiles as wide as their words, sharing what's left: on a narrow screen a whole tile wraps, never its value. -->
	<div class="flex flex-wrap gap-2">
		{#each stats as stat (stat.label)}
			<div class="grid flex-1 gap-0.5 rounded-lg bg-muted/50 px-2.5 py-2 whitespace-nowrap">
				<span class="text-xs text-muted-foreground">{stat.label}</span>
				<span class={["font-medium tabular-nums", stat.bad && "text-destructive"]}>{stat.value}</span>
			</div>
		{/each}
	</div>
	<dl class="flex flex-wrap gap-x-6 gap-y-1.5 text-sm">
		{#if setOff}
			<div class="flex min-w-0 gap-2">
				<dt class="shrink-0 text-muted-foreground">Sets it off</dt>
				<dd class="wrap-anywhere">{setOff}</dd>
			</div>
		{/if}
		<div class="flex gap-2">
			<dt class="text-muted-foreground">Created</dt>
			<dd><RelativeTime at={task.created_at} /></dd>
		</div>
		{#if task.ended_at}
			<div class="flex gap-2">
				<dt class="text-muted-foreground">Ended</dt>
				<dd><RelativeTime at={task.ended_at} /></dd>
			</div>
		{/if}
	</dl>
	<p class="text-xs text-muted-foreground">{TASK_STATE_HINT[taskState(task)]}</p>
	{#if task.written_by_task}
		<div class="grid gap-1 rounded-lg border p-3 text-sm">
			<span class="text-xs font-medium">Can't issue decrees</span>
			<p>
				A decree task <EntityLink kind="task" id={task.written_by_task} /> issued wrote its code, so its ctx.decree always throws, whoever
				changes it later, and nothing it does can set off a decree elsewhere. Decrees can't set off decrees.
			</p>
		</div>
	{/if}
	{#if task.issued.length}
		<div class="grid gap-1.5">
			<span class="text-xs text-muted-foreground">Decrees it issued, latest first</span>
			<ul class="grid max-h-36 grid-cols-1 gap-1 overflow-y-auto text-sm">
				{#each task.issued as d (d.id)}
					<li class="flex min-w-0 items-center gap-2">
						<EntityLink kind="decree" id={d.id} />
						<span class="min-w-0 flex-1 truncate" title={d.text}>{d.text}</span>
						<span class="shrink-0 text-xs text-muted-foreground">as {d.by.name ?? d.by.id}</span>
						<StatusDot kind="decree" status={d.status} />
					</li>
				{/each}
			</ul>
		</div>
	{/if}
	{#if task.last_error}
		<div class="grid gap-1 rounded-lg border border-destructive/25 bg-destructive/5 p-3">
			<span class="text-xs font-medium text-destructive">Last error</span>
			<pre class="max-h-36 overflow-auto text-xs whitespace-pre-wrap wrap-anywhere text-destructive">{task.last_error}</pre>
		</div>
	{/if}
</section>
