<script lang="ts">
	import ArrowDownRight from "@lucide/svelte/icons/arrow-down-right";
	import ArrowUpRight from "@lucide/svelte/icons/arrow-up-right";
	import type { Component, Snippet } from "svelte";
	import Sparkline from "#lib/components/sparkline.svelte";
	import { Skeleton } from "#lib/components/ui/skeleton/index.js";
	import { TONE_CHIP, TONE_TEXT, type Tone } from "#lib/tones.ts";

	/**
	 * One figure on a dashboard: what it is, its value (undefined while loading), how it moved since the period
	 * before (`change`, a fraction, and what that period was), a trend, and a line of detail. With `href` the
	 * whole card opens that page.
	 */
	let {
		label,
		value,
		icon: Icon,
		tone = "accent",
		change,
		since,
		trend,
		href,
		valueTone,
		hint,
	}: {
		label: string;
		value: string | undefined;
		icon: Component;
		tone?: Tone;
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

<svelte:element
	this={href ? "a" : "div"}
	{href}
	class={[
		"flex flex-col gap-3 rounded-xl bg-card p-4 text-card-foreground shadow-xs ring-1 ring-foreground/10",
		href && "transition-colors hover:bg-accent/40 hover:ring-primary/30",
	]}
>
	<div class="flex items-center gap-2">
		<span class={["flex size-7 items-center justify-center rounded-md", TONE_CHIP[tone]]}><Icon class="size-4" /></span>
		<span class="text-sm text-muted-foreground">{label}</span>
	</div>
	<div class="flex items-end justify-between gap-3">
		{#if value === undefined}
			<Skeleton class="h-8 w-24" />
		{:else}
			<span class={["text-3xl font-semibold tracking-tight tabular-nums", valueTone && TONE_TEXT[valueTone]]}>{value}</span>
		{/if}
		{#if trend}<Sparkline values={trend} label={`${label}, day by day`} class={["mb-1 max-w-24", TONE_TEXT[tone]]} />{/if}
	</div>
	{#if change !== undefined}
		<span class="-mt-1 flex items-center gap-1 text-xs text-muted-foreground">
			{#if change === null}
				<span>Nothing {since} to compare with</span>
			{:else}
				{#if change >= 0}<ArrowUpRight class="size-3.5 shrink-0" />{:else}<ArrowDownRight class="size-3.5 shrink-0" />{/if}
				<span class="tabular-nums">{change === 0 ? "Same as" : `${percent(change)} ${change > 0 ? "up on" : "down on"}`} {since}</span>
			{/if}
		</span>
	{/if}
	{#if hint}<div class="mt-auto border-t pt-2 text-xs text-muted-foreground">{@render hint()}</div>{/if}
</svelte:element>
