<script lang="ts">
	import ArrowUp from "@lucide/svelte/icons/arrow-up";
	import Search from "@lucide/svelte/icons/search";
	import { SvelteSet } from "svelte/reactivity";
	import type { DecreeSummary, HistoryCounts } from "$api";
	import { lookOf } from "#lib/badges.ts";
	import BrandMark from "#lib/components/brand-mark.svelte";
	import Segmented from "#lib/components/segmented.svelte";
	import StatusBadge from "#lib/components/status-badge.svelte";
	import { Button } from "#lib/components/ui/button/index.js";
	import { Input } from "#lib/components/ui/input/index.js";
	import { byDay, dayHeading, dayKey } from "#lib/days.ts";
	import { clock, count, usd } from "#lib/format.ts";
	import { TONE_DOT } from "#lib/tones.ts";
	import { type History, itemKey, type TimelineItem, timeline } from "#lib/timeline.ts";

	/**
	 * A user's conversation with Herald, by day: what they said on the left, what Herald DMed them on the right,
	 * and under each decree how it ended. Filtered by kind and searched by text. It holds the stretch loaded so far;
	 * `onolder` loads the stretch before it, when `more` says there is one.
	 */
	let {
		history,
		counts,
		more = false,
		loading = false,
		onolder,
	}: { history: History; counts?: HistoryCounts; more?: boolean; loading?: boolean; onolder?: () => void } = $props();

	/** How far back the loaded history reaches, mid-sentence: "yesterday", "Monday, Dec 7". */
	const since = (at: number) => dayHeading(dayKey(at)).replace(/^(Today|Yesterday)$/, (word) => word.toLowerCase());

	/** Past a screen or two of scrolling, a way back up. */
	let scrolled = $state(0);
	const items = $derived(timeline(history));

	type Filter = "all" | "decrees" | "failed" | "builtin" | "dms";
	/** Which items each filter keeps. */
	const FILTERS: Record<Filter, { label: string; keep: (item: TimelineItem) => boolean }> = {
		all: { label: "All", keep: () => true },
		decrees: { label: "Decrees", keep: (item) => decreeOf(item) !== undefined },
		failed: { label: "Failed", keep: (item) => decreeOf(item)?.status === "error" },
		builtin: { label: "Built-in", keep: (item) => item.kind === "message" && item.message.handled_as === "builtin" },
		dms: { label: "Herald's DMs", keep: (item) => item.kind === "dm" },
	};
	let filter = $state<Filter>("all");
	let search = $state("");

	const decreeOf = (item: TimelineItem): DecreeSummary | undefined => (item.kind === "dm" ? undefined : item.decree);
	const textOf = (item: TimelineItem) => (item.kind === "message" ? item.message.text : item.kind === "dm" ? item.dm.text : item.decree.text);
	const shown = $derived.by(() => {
		const q = search.trim().toLowerCase();
		const matches = (item: TimelineItem) => !q || [textOf(item), decreeOf(item)?.outcome ?? ""].some((t) => t.toLowerCase().includes(q));
		return items.filter((item) => FILTERS[filter].keep(item) && matches(item));
	});
	const days = $derived(byDay(shown, (item) => item.at));
	/** How many each filter finds: over their whole history when Herald said, else over what's loaded. */
	const total = (f: Filter) => counts?.[f] ?? items.filter(FILTERS[f].keep).length;
	/** Filters that would find nothing are left out (but never "All", nor the one chosen). */
	const options = $derived(
		(Object.keys(FILTERS) as Filter[])
			.map((value) => ({ value, label: FILTERS[value].label, count: total(value) }))
			.filter((o) => o.value === "all" || o.value === filter || o.count > 0),
	);
	const kept = $derived(items.filter(FILTERS[filter].keep).length);

	/** Text past either of these is clamped until opened. */
	const LONG_CHARS = 280;
	const LONG_LINES = 4;
	const opened = new SvelteSet<string>();
	const isLong = (text: string) => text.length > LONG_CHARS || text.split("\n").length > LONG_LINES;
	const toggle = (key: string) => (opened.has(key) ? opened.delete(key) : opened.add(key));
</script>

{#snippet said(text: string, key: string)}
	{@const clamp = isLong(text) && !opened.has(key)}
	<p class={["whitespace-pre-wrap wrap-anywhere", clamp && "line-clamp-4"]}>{text}</p>
	{#if isLong(text)}
		<Button variant="link" size="xs" class="h-auto w-fit p-0 text-xs opacity-80" onclick={() => toggle(key)}>{opened.has(key) ? "Show less" : "Show more"}</Button>
	{/if}
{/snippet}

{#snippet outcome(decree: DecreeSummary)}
	{@const look = lookOf({ kind: "decree", status: decree.status })}
	<a
		href={`/decrees/${decree.id}`}
		class={[
			"group grid gap-1 rounded-lg border px-3 py-2 text-xs transition-colors hover:bg-accent/50",
			decree.status === "error" && "border-red-500/25 bg-red-500/5",
		]}
	>
		<span class="flex flex-wrap items-center gap-x-2 gap-y-1">
			<span class={["size-1.5 rounded-full", TONE_DOT[look.tone]]}></span>
			<span class="font-medium">Decree <span class="font-mono">#{decree.id}</span></span>
			<StatusBadge kind="decree" status={decree.status} />
			<span class="ml-auto text-muted-foreground tabular-nums">{usd(decree.cost)}</span>
		</span>
		{#if decree.outcome}
			<span class={["line-clamp-3 wrap-anywhere text-muted-foreground", decree.status === "error" && "text-red-700 dark:text-red-300"]} title={decree.outcome}>{decree.outcome}</span>
		{/if}
	</a>
{/snippet}

<svelte:window bind:scrollY={scrolled} />

<div class="grid min-w-0 gap-4">
	<div class="z-20 flex min-w-0 flex-wrap items-center gap-2 bg-background py-2 md:sticky md:top-12">
		<Segmented label="Show" bind:value={filter} {options} wrap />
		<div class="relative ml-auto w-full sm:w-64">
			<Search class="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
			<Input class="h-8 pl-8" placeholder="Search the conversation" aria-label="Search the conversation" bind:value={search} />
		</div>
	</div>

	{#each days as group (group.day)}
		<section class="grid gap-3" aria-label={dayHeading(group.day)}>
			<h3 class="sticky top-12 z-10 -mx-1 bg-background px-1 py-1.5 text-xs font-semibold tracking-wide text-muted-foreground uppercase md:top-24">
				{dayHeading(group.day)}
			</h3>
			<ol class="grid gap-4">
				{#each group.items as item (itemKey(item))}
					{@const key = itemKey(item)}
					{#if item.kind === "dm"}
						<li class="flex justify-end gap-2 pl-8 sm:pl-16">
							<div class="grid max-w-[min(42rem,100%)] justify-items-end gap-1">
								<span class="flex items-center gap-2 text-xs text-muted-foreground">
									Herald · {clock(item.at)}
									{#if item.dm.files}· {count(item.dm.files)} {item.dm.files === 1 ? "file" : "files"}{/if}
								</span>
								<div class="grid gap-1 rounded-2xl rounded-tr-sm bg-primary/10 px-3.5 py-2 text-sm text-foreground ring-1 ring-primary/15">
									{#if item.dm.text}{@render said(item.dm.text, key)}{:else}<p class="text-muted-foreground italic">(no text)</p>{/if}
								</div>
							</div>
							<BrandMark class="mt-5 size-6 rounded-md" />
						</li>
					{:else}
						{@const decree = decreeOf(item)}
						<li class="grid max-w-[min(42rem,100%)] gap-1.5 pr-8 sm:pr-16">
							<span class="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
								{clock(item.at)}
								{#if item.kind === "message"}
									· {item.message.is_dm ? "DM" : "mention"}
									<StatusBadge kind="handled" status={item.message.handled_as} />
								{:else}
									· decree
								{/if}
							</span>
							<div class="grid w-fit max-w-full gap-1 rounded-2xl rounded-tl-sm bg-muted px-3.5 py-2 text-sm">
								{@render said(textOf(item), key)}
							</div>
							{#if decree}{@render outcome(decree)}{/if}
						</li>
					{/if}
				{/each}
			</ol>
		</section>
	{:else}
		<p class="py-12 text-center text-sm text-muted-foreground">{items.length ? "Nothing matches here yet." : "Nothing yet."}</p>
	{/each}

	<div class="flex flex-col items-center gap-2 border-t pt-4 text-xs text-muted-foreground">
		{#if more}
			<span>
				{kept} of {total(filter)} shown, back to {items.length ? since(items.at(-1)!.at) : "now"}.
			</span>
			<Button variant="outline" size="sm" disabled={loading} onclick={() => onolder?.()}>{loading ? "Loading…" : "Load older"}</Button>
		{:else if items.length}
			<span>That's everything since they first wrote to Herald.</span>
		{/if}
	</div>
</div>

{#if scrolled > 1200}
	<Button
		size="icon"
		variant="outline"
		class="fixed right-4 bottom-4 z-30 rounded-full shadow-md md:right-6 md:bottom-6"
		aria-label="Back to the top"
		title="Back to the top"
		onclick={() => window.scrollTo({ top: 0, behavior: "smooth" })}><ArrowUp /></Button
	>
{/if}
