<script lang="ts">
	import { BarChart, LineChart } from "layerchart";
	import type { Chart as ChartSpec } from "$api";
	import * as Chart from "#lib/components/ui/chart/index.js";

	/** The chart Claude suggested for an answer's table: its x column against one or more y columns. */
	let { spec, columns, rows }: { spec: ChartSpec; columns: string[]; rows: unknown[][] } = $props();

	const COLORS = ["var(--chart-1)", "var(--chart-2)", "var(--chart-3)", "var(--chart-4)", "var(--chart-5)"];
	const DATE = /^\d{4}-\d{2}-\d{2}/;

	const config = $derived(
		Object.fromEntries(spec.y.map((y, i) => [y, { label: y, color: COLORS[i % COLORS.length]! }])) satisfies Chart.ChartConfig,
	);
	/** Rows as objects; days as dates for a line, so its x axis is time. */
	const data = $derived.by(() => {
		const at = (name: string) => columns.indexOf(name);
		const asDates = spec.type === "line" && rows.every((r) => DATE.test(String(r[at(spec.x)])));
		return rows.map((r) => ({
			x: asDates ? new Date(String(r[at(spec.x)])) : String(r[at(spec.x)]),
			...Object.fromEntries(spec.y.map((y) => [y, Number(r[at(y)])])),
		}));
	});
	const series = $derived(spec.y.map((key) => ({ key, label: key, color: config[key]!.color })));
</script>

<Chart.Container config={config} class="aspect-auto h-64 w-full" aria-label={`${spec.type} chart of ${spec.y.join(", ")} by ${spec.x}`}>
	{#if spec.type === "line"}
		<LineChart {data} x="x" {series}>
			{#snippet tooltip()}<Chart.Tooltip />{/snippet}
		</LineChart>
	{:else}
		<BarChart {data} x="x" {series} seriesLayout={series.length > 1 ? "group" : undefined}>
			{#snippet tooltip()}<Chart.Tooltip />{/snippet}
		</BarChart>
	{/if}
</Chart.Container>
