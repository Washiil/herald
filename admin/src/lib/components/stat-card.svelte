<script lang="ts">
	import ArrowDownRight from "@lucide/svelte/icons/arrow-down-right";
	import ArrowUpRight from "@lucide/svelte/icons/arrow-up-right";
	import type { Snippet } from "svelte";
	import Sparkline from "#lib/components/sparkline.svelte";
	import { Skeleton } from "#lib/components/ui/skeleton/index.js";
	import { TONE_TEXT, type Tone } from "#lib/tones.ts";

	/**
	 * One figure on a dashboard, as a cell of a StatRow: what it is, its value (undefined while loading), how it moved
	 * since the period before (`change`, a fraction, and what that period was), a trend, and a line of detail. With
	 * `href` the whole cell opens that page.
	 */
	let {
		label,
		value,
		change,
		since,
		trend,
		href,
		valueTone,
		hint,
	}: {
		label: string;
		value: string | undefined;
		change?: number | null;
		since?: string;
		trend?: number[];
		href?: string;
		/** Colours the value itself, e.g. red when something failed. */
		valueTone?: Tone;
		hint?: Snippet;
	} = $props();

	const percent = (n: number) => `${Math.round(Math.abs(n) * 100)}%`;
</script>

<svelte:element this={href ? "a" : "div"} {href} class={["flex min-w-0 flex-col gap-1.5 bg-card p-4", href && "transition-colors hover:bg-muted/60 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"]}>
	<span class="truncate text-muted-foreground">{label}</span>
	<div class="flex items-end justify-between gap-3">
		{#if value === undefined}
			<Skeleton class="h-7 w-20" />
		{:else}
			<span class={["truncate text-2xl font-semibold tracking-tight tabular-nums", valueTone && TONE_TEXT[valueTone]]}>{value}</span>
		{/if}
		{#if trend}<Sparkline values={trend} label={`${label}, day by day`} class="mb-1 max-w-20 text-foreground/60" />{/if}
	</div>
	{#if change !== undefined}
		<span class="flex items-center gap-1 text-xs text-muted-foreground">
			{#if change === null}
				<span>Nothing {since} to compare with</span>
			{:else}
				{#if change >= 0}<ArrowUpRight class="size-3.5 shrink-0 text-muted-foreground" />{:else}<ArrowDownRight class="size-3.5 shrink-0 text-muted-foreground" />{/if}
				<span class="tabular-nums">
					<span class="text-foreground/80">{change === 0 ? "Same as" : `${percent(change)} ${change > 0 ? "up on" : "down on"}`}</span>
					{since}
				</span>
			{/if}
		</span>
	{/if}
	{#if hint}<div class="text-xs text-muted-foreground">{@render hint()}</div>{/if}
</svelte:element>
