<script lang="ts">
	import type { Snippet } from "svelte";

	/**
	 * A dashboard's key figures (StatCards) as one bordered strip, divided by hairlines: two across on a small screen,
	 * four on a wide one. The hairlines are the strip's background showing between its cells, so they stay right
	 * however the cells wrap.
	 */
	let { label, children }: { label: string; children: Snippet } = $props();
</script>

<section aria-label={label} class="grid gap-px overflow-hidden rounded-lg border bg-border sm:grid-cols-2 xl:grid-cols-4">
	{@render children()}
</section>
