<script lang="ts">
	import { createQuery } from "@tanstack/svelte-query";
	import { tick } from "svelte";
	import LoadError from "#lib/components/load-error.svelte";
	import PageHeader from "#lib/components/page-header.svelte";
	import Segmented from "#lib/components/segmented.svelte";
	import { clock } from "#lib/format.ts";
	import { live, type LogEvent } from "#lib/live.svelte.ts";
	import { queries } from "#lib/queries.ts";

	const LEVELS = ["debug", "info", "warn", "error"] as const;
	type Level = (typeof LEVELS)[number];

	const earlier = createQuery(() => queries.logs());
	let shown = $state<Record<Level, boolean>>({ debug: true, info: true, warn: true, error: true });
	let following = $state(true);
	let list: HTMLOListElement | undefined = $state();

	/** The lines from before the page opened, then the live ones after them (both carry the stream's numbering). */
	const lines = $derived.by(() => {
		const before = (earlier.data ?? []).filter((e): e is LogEvent => e.type === "log");
		const last = before.at(-1)?.seq ?? 0;
		return [...before, ...live.logs.filter((e) => e.seq > last)].filter((e) => shown[e.data.level]);
	});

	// Keep the newest line in view unless the reader paused to look at something.
	$effect(() => {
		void lines.length;
		if (!following) return;
		void tick().then(() => list?.lastElementChild?.scrollIntoView({ block: "end" }));
	});

	/** Scrolling up to read pauses following; scrolling back to the bottom resumes it. */
	function onscroll() {
		if (!list) return;
		following = list.scrollHeight - list.scrollTop - list.clientHeight < 8;
	}

	const TONE: Record<Level, string> = {
		debug: "text-muted-foreground",
		info: "",
		warn: "text-warning",
		error: "text-destructive",
	};
</script>

<PageHeader>
	{#snippet actions()}
		<Segmented
			label="Follow"
			options={[
				{ value: true, label: "Follow" },
				{ value: false, label: "Paused" },
			]}
			bind:value={following}
		/>
	{/snippet}
</PageHeader>

<!-- Levels shown, each on or off: a row like the panel's other switches, but several may be on. -->
<div class="mb-3 flex flex-wrap items-center gap-2">
	<span class="text-muted-foreground">Levels</span>
	<div role="group" aria-label="Levels shown" class="inline-flex h-8 items-center gap-0.5 rounded-md border p-0.5 text-xs">
		{#each LEVELS as level (level)}
			<button
				type="button"
				aria-pressed={shown[level]}
				class={["h-6.5 rounded-sm px-2.5 font-medium transition-colors", shown[level] ? ["bg-foreground/8", TONE[level] || "text-foreground"] : "text-faint line-through hover:text-muted-foreground"]}
				onclick={() => (shown[level] = !shown[level])}>{level}</button
			>
		{/each}
	</div>
</div>

<!-- The earlier lines failing to load leaves the live ones, so the box stays, under why. -->
{#if earlier.isError}<LoadError what="the earlier log lines" error={earlier.error} retry={earlier.refetch} class="mb-3" />{/if}

<div class="overflow-hidden rounded-lg border bg-card">
	<ol bind:this={list} {onscroll} class="h-[calc(100svh-17rem)] min-h-64 overflow-auto p-3 font-mono text-xs" aria-label="Log lines" aria-live="off">
		{#each lines as line (line.seq)}
			<!-- Time, level, then the message in a column of its own: a long line wraps under its message, not under the time. -->
			<li class={["grid grid-cols-[auto_2.75rem_minmax(0,1fr)] gap-x-2", TONE[line.data.level]]}>
				<time class="text-faint">{clock(line.data.at)}</time>
				<span class="text-muted-foreground">{line.data.level}</span>
				<span class="whitespace-pre-wrap break-all">{#if line.data.scope}<span class="text-muted-foreground">[{line.data.scope}]</span>{" "}{/if}{line.data.text}</span>
			</li>
		{:else}
			<li class="text-muted-foreground">{earlier.isPending ? "Loading…" : earlier.isError ? "No new log lines at these levels." : "No log lines at these levels."}</li>
		{/each}
		{#if following && lines.length}<li class="mt-1 animate-pulse text-muted-foreground" aria-hidden="true">▍</li>{/if}
	</ol>
	<p class="flex items-center gap-2 border-t px-3 py-2 text-xs text-muted-foreground">
		<span class="tabular-nums">{lines.length} line{lines.length === 1 ? "" : "s"}</span>
		<span>·</span>
		<span>{following ? "following: new lines appear as Herald logs them" : "paused: scroll to the bottom, or choose Follow, to follow again"}</span>
	</p>
</div>
