<script lang="ts">
	import { scopedPath } from "#lib/guild.ts";
	import type { Snippet } from "svelte";
	import type { TaskSummary } from "$api";
	import { lookOf, TASK_STATE_HINT, taskState } from "#lib/badges.ts";
	import RelativeTime from "#lib/components/relative-time.svelte";
	import { ago, count } from "#lib/format.ts";
	import { doings } from "#lib/tasks.ts";
	import { time } from "#lib/time.svelte.ts";
	import { TONE_DOT, TONE_TEXT } from "#lib/tones.ts";

	/**
	 * An active task as a card, opening its page: its state as a dot and a word, what it does, what sets it off and what it
	 * shares with other tasks; then its failures in a row and last error if it's failing, else when it runs next and how
	 * often it has; and a strip of its latest runs (a red mark for each that failed). `actions` (restart, cancel) sit in
	 * its corner, above the link.
	 * A failing task's whole error is in the link's tooltip, as the line on the card is cut short.
	 */
	let { task, actions }: { task: TaskSummary; actions?: Snippet } = $props();
	const state = $derived(taskState(task));
	const look = $derived(lookOf({ kind: "taskState", status: state }));
	const failing = $derived(state === "failing");
	const how = $derived(doings(task.pulse));
	const runs = $derived(`ran ${count(task.runs)} time${task.runs === 1 ? "" : "s"}`);
	/** When a timer fires next, until it's due (a run it starts refreshes the card soon after). */
	const next = $derived(task.pulse?.nextRunAt && task.pulse.nextRunAt > time.now ? task.pulse.nextRunAt : null);
</script>

<!-- The whole card opens the task: its name's link covers it, and only the actions sit above that. -->
<div
	class={[
		"group relative grid min-w-0 content-between gap-3 rounded-lg border p-3.5 transition-colors has-[a:focus-visible]:outline-2 has-[a:focus-visible]:outline-ring",
		failing ? "border-destructive/25 bg-destructive/5 hover:bg-destructive/8" : "bg-card hover:border-input hover:bg-muted/50",
	]}
>
	<div class="flex min-w-0 items-start gap-2.5">
		<span class={["mt-1.5 size-1.5 shrink-0 rounded-full", TONE_DOT[look.tone], state === "running" && "ring-3 ring-success/15"]}></span>
		<div class="grid min-w-0 flex-1">
			<a
				href={scopedPath(`/tasks/${task.id}`)}
				class="truncate font-medium outline-none after:absolute after:inset-0"
				title={failing && task.last_error ? `${task.description}\n\n${task.last_error}` : task.description}>{task.description}</a
			>
			<span class="truncate text-xs text-muted-foreground">{how ?? (state === "dormant" ? "not running" : task.id)}</span>
		</div>
		<span class={["relative shrink-0 text-[11px]", state === "running" ? "text-muted-foreground" : TONE_TEXT[look.tone]]} title={TASK_STATE_HINT[state]}>{look.label}</span>
	</div>
	<div class="flex min-w-0 items-end justify-between gap-3">
		<span class={["min-w-0 truncate text-xs", failing ? "text-destructive" : "text-muted-foreground"]}>
			{#if failing}
				{task.failures}× in a row{task.last_error ? ` · ${task.last_error}` : ""}
			{:else if next}
				next {ago(next, time.now)} · {runs}
			{:else if task.last_run_at}
				{runs} · last <RelativeTime at={task.last_run_at} />
			{:else}
				{task.runs ? runs : "hasn't run yet"}
			{/if}
		</span>
		<!-- Shown on hover or focus where there's a mouse; always on a touch screen, which can't hover. -->
		{#if actions}
			<div class="relative -my-1 ml-auto [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-focus-within:opacity-100 [@media(hover:hover)]:group-hover:opacity-100">
				{@render actions()}
			</div>
		{/if}
		{#if task.pulse?.recentRuns.length}
			<span class="flex h-4 shrink-0 items-end gap-0.5" role="img" aria-label={`Latest runs: ${task.pulse.recentRuns.filter((ok) => !ok).length} of ${task.pulse.recentRuns.length} failed`}>
				{#each task.pulse.recentRuns as ok, i (i)}<span class={["h-full w-[3px] rounded-[1px]", ok ? "bg-foreground/25" : "bg-brand"]}></span>{/each}
			</span>
		{/if}
	</div>
</div>
