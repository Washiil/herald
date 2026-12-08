<script lang="ts">
	import { SvelteSet } from "svelte/reactivity";
	import type { DecreeSummary } from "$api";
	import EntityLink from "#lib/components/entity-link.svelte";
	import RelativeTime from "#lib/components/relative-time.svelte";
	import StatusBadge from "#lib/components/status-badge.svelte";
	import { Button } from "#lib/components/ui/button/index.js";
	import { count, usd } from "#lib/format.ts";
	import { type History, itemKey, timeline } from "#lib/timeline.ts";

	let { history }: { history: History } = $props();
	const items = $derived(timeline(history));

	/** Text past either of these is clamped until opened. */
	const LONG_CHARS = 400;
	const LONG_LINES = 6;
	const opened = new SvelteSet<string>();
	const isLong = (text: string) => text.length > LONG_CHARS || text.split("\n").length > LONG_LINES;
	const toggle = (key: string) => (opened.has(key) ? opened.delete(key) : opened.add(key));
</script>

{#snippet said(text: string, key: string)}
	{@const clamp = isLong(text) && !opened.has(key)}
	<p class={["whitespace-pre-wrap wrap-anywhere", clamp && "line-clamp-6"]}>{text}</p>
	{#if isLong(text)}
		<Button variant="link" size="xs" class="h-auto w-fit p-0 text-muted-foreground" onclick={() => toggle(key)}>{opened.has(key) ? "Show less" : "Show all"}</Button>
	{/if}
{/snippet}

{#snippet decreeLine(decree: DecreeSummary)}
	<span class="flex flex-wrap items-center gap-2">
		<EntityLink kind="decree" id={decree.id} />
		<StatusBadge kind="decree" status={decree.status} />
		<span class="text-muted-foreground">{usd(decree.cost)}</span>
		{#if decree.outcome}<span class="min-w-0 wrap-anywhere text-muted-foreground">{decree.outcome}</span>{/if}
	</span>
{/snippet}

<ol class="grid min-w-0 gap-3 text-sm" aria-label="Timeline">
	{#each items as item (itemKey(item))}
		{@const key = itemKey(item)}
		<li class={["grid min-w-0 gap-1 border-l-2 pl-3", item.kind === "dm" && "border-primary/60"]}>
			<span class="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
				<RelativeTime at={item.at} />
				{#if item.kind === "message"}
					<StatusBadge kind="handled" status={item.message.handled_as} />
					<span>{item.message.is_dm ? "They DMed Herald" : "They mentioned Herald"}</span>
				{:else if item.kind === "dm"}
					<span class="font-medium text-foreground">Herald DMed them</span>
					{#if item.dm.files}<span>{count(item.dm.files)} {item.dm.files === 1 ? "file" : "files"}</span>{/if}
				{:else}
					<span>Decree</span>
				{/if}
			</span>
			{#if item.kind === "message"}
				{@render said(item.message.text, key)}
				{#if item.decree}{@render decreeLine(item.decree)}{/if}
			{:else if item.kind === "dm"}
				{#if item.dm.text}{@render said(item.dm.text, key)}{:else}<p class="text-muted-foreground">(no text)</p>{/if}
			{:else}
				{@render said(item.decree.text, key)}
				{@render decreeLine(item.decree)}
			{/if}
		</li>
	{:else}
		<li class="text-muted-foreground">Nothing yet.</li>
	{/each}
</ol>
