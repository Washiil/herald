<script lang="ts">
	import type { ClassValue } from "svelte/elements";

	/** A tiny trend line under a figure: no axes, just its shape, in the current text colour. */
	let { values, label, class: className }: { values: number[]; label: string; class?: ClassValue } = $props();

	const W = 100;
	const H = 28;
	const points = $derived.by(() => {
		const max = Math.max(...values, 0);
		const step = values.length > 1 ? W / (values.length - 1) : W;
		return values.map((v, i) => [i * step, H - 2 - (max ? (v / max) * (H - 4) : 0)] as const);
	});
	const line = $derived(points.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(" "));
	const area = $derived(`0,${H} ${line} ${W},${H}`);
</script>

{#if values.length > 1}
	<svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" class={["h-7 w-full overflow-visible", className]} role="img" aria-label={label}>
		<polygon points={area} fill="currentColor" opacity="0.12" />
		<polyline points={line} fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" stroke-linecap="round" vector-effect="non-scaling-stroke" />
	</svg>
{/if}
