<script lang="ts">
	import type { Snippet } from "svelte";

	/** The small line over each of Claude's replies: who's speaking, what it looked up, and what's said after (a model, a cost, "Writing…"). */
	let { lookups, children }: { lookups: string[]; children?: Snippet } = $props();
</script>

<p class="flex min-w-0 flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground">
	<span class="font-medium text-foreground">Claude</span>
	{#if lookups.length}<span class="min-w-0 truncate" title={lookups.join(", ")}>· looked up {lookups.join(", ")}</span>{/if}
	{#if children}<span class="text-faint">·</span>{@render children()}{/if}
</p>
