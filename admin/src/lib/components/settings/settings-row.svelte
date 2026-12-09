<script lang="ts">
	import type { Snippet } from "svelte";

	/**
	 * One setting: what it is and a line on what it does on the left, its control on the right (under it on a phone).
	 * `details` takes the place of the description when that line has links or live parts.
	 */
	let {
		label,
		description,
		details,
		children,
	}: { label: string; description?: string; details?: Snippet; children?: Snippet } = $props();
</script>

<div class="flex flex-col gap-3 px-4 py-3.5 sm:flex-row sm:items-center sm:gap-6">
	<div class="grid min-w-0 flex-1 gap-0.5">
		<span>{label}</span>
		{#if details}
			<span class="text-xs text-muted-foreground">{@render details()}</span>
		{:else if description}
			<span class="text-xs text-muted-foreground">{description}</span>
		{/if}
	</div>
	{#if children}<div class="flex shrink-0 items-center gap-2">{@render children()}</div>{/if}
</div>
