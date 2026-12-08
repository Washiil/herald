<script lang="ts">
	import { createQuery } from "@tanstack/svelte-query";
	import { tick } from "svelte";
	import { Badge } from "#lib/components/ui/badge/index.js";
	import { Button } from "#lib/components/ui/button/index.js";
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
		warn: "text-amber-600 dark:text-amber-400",
		error: "text-destructive",
	};
</script>

<div class="mb-3 flex flex-wrap items-center gap-2">
	<span class="text-sm text-muted-foreground">Show</span>
	{#each LEVELS as level (level)}
		<Button size="sm" variant={shown[level] ? "secondary" : "ghost"} aria-pressed={shown[level]} onclick={() => (shown[level] = !shown[level])}>
			{level}
		</Button>
	{/each}
	<Button class="ml-auto" size="sm" variant="outline" aria-pressed={!following} onclick={() => (following = !following)}>
		{following ? "Pause" : "Follow"}
	</Button>
</div>

<ol bind:this={list} {onscroll} class="h-[calc(100svh-10rem)] overflow-auto rounded-md border bg-muted/30 p-3 font-mono text-xs" aria-label="Log lines" aria-live="off">
	{#each lines as line (line.seq)}
		<li class={["whitespace-pre-wrap break-all", TONE[line.data.level]]}>
			<time class="text-muted-foreground">{clock(line.data.at)}</time>
			<Badge variant="outline" class="mx-1 px-1 py-0 text-[10px]">{line.data.level}</Badge>
			{#if line.data.scope}<span class="text-muted-foreground">[{line.data.scope}]</span>{/if}
			{line.data.text}
		</li>
	{:else}
		<li class="text-muted-foreground">{earlier.isPending ? "Loading…" : "No log lines."}</li>
	{/each}
</ol>
