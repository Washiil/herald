<script lang="ts">
	import { AreaChart } from "layerchart";
	import type { DaySpend } from "$api";
	import * as Chart from "#lib/components/ui/chart/index.js";
	import { usd } from "#lib/format.ts";

	let { days }: { days: DaySpend[] } = $props();

	/** Each source of spend, as the chart labels and colours it. */
	const config = {
		decree: { label: "Decrees", color: "var(--chart-1)" },
		ai: { label: "ctx.ai", color: "var(--chart-2)" },
		admin: { label: "Admin AI", color: "var(--chart-3)" },
	} satisfies Chart.ChartConfig;
	type Source = keyof typeof config;
	const SOURCES = Object.keys(config) as Source[];

	/** One row per day, a column per source; days with no spend are left out by the API, so filled in here. */
	const rows = $derived.by(() => {
		const byDay = new Map<string, Record<Source, number>>();
		for (const d of days) {
			const row = byDay.get(d.day) ?? { decree: 0, ai: 0, admin: 0 };
			if (d.source in row) row[d.source as Source] += d.cost;
			byDay.set(d.day, row);
		}
		return [...byDay].map(([day, spend]) => ({ date: new Date(`${day}T00:00`), ...spend }));
	});
</script>

{#if rows.length}
	<Chart.Container config={config} class="aspect-auto h-60 w-full">
		<AreaChart
			data={rows}
			x="date"
			series={SOURCES.map((key) => ({ key, label: config[key].label, color: config[key].color }))}
			seriesLayout="stack"
			props={{ yAxis: { format: (v: number) => usd(v) }, xAxis: { format: (d: Date) => d.toLocaleDateString(undefined, { month: "short", day: "numeric" }) } }}
		>
			{#snippet tooltip()}
				<Chart.Tooltip />
			{/snippet}
		</AreaChart>
	</Chart.Container>
{:else}
	<p class="py-16 text-center text-sm text-muted-foreground">No spend in the last 30 days.</p>
{/if}
