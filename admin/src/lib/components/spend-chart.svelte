<script lang="ts">
	import { BarChart } from "layerchart";
	import type { ClassValue } from "svelte/elements";
	import type { DaySpend } from "$api";
	import * as Chart from "#lib/components/ui/chart/index.js";
	import { shortDay } from "#lib/days.ts";
	import { usd } from "#lib/format.ts";
	import { isSource, SOURCES, type Source } from "#lib/sources.ts";

	/** Spend per day as stacked bars, one per source, over every day in `range` (days without spend show as gaps). */
	let { days, range, class: className = "h-60" }: { days: DaySpend[]; range: string[]; class?: ClassValue } = $props();

	/** Each source of spend, as the chart labels and colours it. */
	const config = Object.fromEntries(Object.entries(SOURCES).map(([key, s]) => [key, { label: s.label, color: s.color }])) as Record<
		Source,
		{ label: string; color: string }
	> satisfies Chart.ChartConfig;
	const KEYS = Object.keys(SOURCES) as Source[];

	/** One row per day of the range, a column per source; the API leaves out days with no spend. */
	const rows = $derived.by(() => {
		const byDay = new Map(range.map((day) => [day, { day, decree: 0, ai: 0, admin: 0 }]));
		for (const d of days) {
			const row = byDay.get(d.day);
			if (row && isSource(d.source)) row[d.source] += d.cost;
		}
		return [...byDay.values()];
	});
	const any = $derived(days.some((d) => d.cost > 0));
	/** Every few days, so labels never crowd: about eight across. */
	const every = $derived(Math.max(1, Math.ceil(range.length / 8)));
</script>

{#if any}
	<Chart.Container {config} class={["aspect-auto w-full", className]}>
		<BarChart
			data={rows}
			x="day"
			series={KEYS.map((key) => ({ key, label: config[key].label, color: config[key].color }))}
			seriesLayout="stack"
			bandPadding={0.25}
			legend
			props={{
				yAxis: { format: (v: number) => usd(v), ticks: 4 },
				xAxis: { format: (d: string) => shortDay(d), ticks: range.filter((_, i) => (range.length - 1 - i) % every === 0), tickMarks: false, tickOcclusion: { padding: 6 } },
				// A hairline of the card's colour between stacked sources, so neighbouring greys read apart.
				bars: { radius: 2, strokeWidth: 1, stroke: "var(--card)" },
			}}
		>
			{#snippet tooltip()}
				<Chart.Tooltip labelFormatter={(d: string) => shortDay(d)} />
			{/snippet}
		</BarChart>
	</Chart.Container>
{:else}
	<p class={["flex items-center justify-center text-sm text-muted-foreground", className]}>No spend in these days.</p>
{/if}
