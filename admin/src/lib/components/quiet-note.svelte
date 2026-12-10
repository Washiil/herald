<script lang="ts">
	import type { Snippet } from "svelte";

	/** A section's one quiet line, in a dashed box, where it has nothing to show (e.g. no live task), maybe with `actions` beside it. */
	let { children, actions }: { children: Snippet; actions?: Snippet } = $props();
</script>

<div class="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-dashed px-4 py-5 text-muted-foreground">
	<p>{@render children()}</p>
	{@render actions?.()}
</div>
