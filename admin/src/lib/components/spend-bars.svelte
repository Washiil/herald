<script lang="ts">
	import { BarChart } from "layerchart";
	import * as Chart from "#lib/components/ui/chart/index.js";
	import { usd } from "#lib/format.ts";

	/** Spend by something (a model, a user), as horizontal bars, biggest first. */
	let { rows, label }: { rows: { label: string; cost: number }[]; label: string } = $props();

	const config = { cost: { label: "Spend", color: "var(--chart-2)" } } satisfies Chart.ChartConfig;
	const top = $derived(rows.toSorted((a, b) => b.cost - a.cost).slice(0, 10));
</script>

{#if top.length}
	<Chart.Container {config} class="aspect-auto w-full" style={`height: ${2.5 + top.length * 1.75}rem`} aria-label={label}>
		<BarChart
			data={top}
			x="cost"
			y="label"
			orientation="horizontal"
			series={[{ key: "cost", label: "Spend", color: config.cost.color }]}
			props={{ xAxis: { format: (v: number) => usd(v) } }}
		>
			{#snippet tooltip()}
				<Chart.Tooltip />
			{/snippet}
		</BarChart>
	</Chart.Container>
{:else}
	<p class="py-8 text-center text-sm text-muted-foreground">No spend in this range.</p>
{/if}
