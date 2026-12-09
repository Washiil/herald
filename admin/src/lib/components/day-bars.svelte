<script lang="ts">
	import type { ClassValue } from "svelte/elements";
	import * as Tooltip from "#lib/components/ui/tooltip/index.js";
	import { shortDay } from "#lib/days.ts";

	/**
	 * A figure per day as plain bars, no axes: the shape of a month at a glance, each day's figure on hover (a screen
	 * reader hears the total and the highlighted day's). `highlight` (today, say) is drawn in the brand's red, the rest
	 * in grey; the first and last days are named underneath.
	 */
	let {
		days,
		highlight,
		format,
		label,
		class: className = "h-44",
	}: {
		/** Every day to show, oldest first (YYYY-MM-DD). */
		days: { day: string; value: number }[];
		highlight?: string;
		format: (value: number) => string;
		label: string;
		class?: ClassValue;
	} = $props();

	const max = $derived(Math.max(0, ...days.map((d) => d.value)));
	/** The highlighted day as the footer names it: "today" when it's the last day shown (the bars end today). */
	const nameOf = (day: string) => (day === days.at(-1)?.day ? "today" : `on ${shortDay(day)}`);
	const summary = $derived.by(() => {
		const total = `${format(days.reduce((sum, d) => sum + d.value, 0))} in all`;
		const lit = days.find((d) => d.day === highlight);
		return `${label}: ${total}${lit ? `, ${format(lit.value)} ${nameOf(lit.day)}` : ""}`;
	});
	/** A bar's height, as a share of the tallest: a day with anything at all stays visible. */
	const height = (value: number) => (max && value ? `max(2px, ${(value / max) * 100}%)` : "1px");
</script>

<div class="grid gap-2">
	<div class={["flex items-end gap-[3px]", className]} role="img" aria-label={summary}>
		{#each days as d (d.day)}
			<Tooltip.Root>
				<!-- For the mouse only: the bars are one picture, summed up in its label, not thirty stops for the keyboard. -->
				<Tooltip.Trigger tabindex={-1}>
					{#snippet child({ props })}
						<div {...props} class="flex h-full min-w-0 flex-1 items-end">
							<div
								class={["w-full rounded-[2px] transition-colors", d.day === highlight ? "bg-brand" : d.value ? "bg-foreground/20 hover:bg-foreground/40" : "bg-foreground/10"]}
								style:height={height(d.value)}
							></div>
						</div>
					{/snippet}
				</Tooltip.Trigger>
				<Tooltip.Content>{shortDay(d.day)} · <span class="tabular-nums">{format(d.value)}</span></Tooltip.Content>
			</Tooltip.Root>
		{/each}
	</div>
	{#if days.length}
		<div class="flex justify-between text-xs text-muted-foreground">
			<span>{shortDay(days[0]!.day)}</span>
			<span>{days.at(-1)!.day === highlight ? "Today" : shortDay(days.at(-1)!.day)}</span>
		</div>
	{/if}
</div>
