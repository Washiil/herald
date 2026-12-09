<script lang="ts">
	import type { Snippet } from "svelte";

	/**
	 * A group of settings under a heading, in one bordered box with a hairline between its rows (SettingsRows, or list
	 * items). `meta` sits beside the heading (a count), `actions` at its right (an "Add" button), `description` under it.
	 */
	let {
		title,
		id,
		meta,
		description,
		actions,
		children,
	}: { title: string; id?: string; meta?: string; description?: string; actions?: Snippet; children: Snippet } = $props();
	const uid = $props.id();
	const heading = `${uid}-heading`;
</script>

<section {id} class="grid scroll-mt-6 gap-3" aria-labelledby={heading}>
	<div class="grid gap-0.5">
		<div class="flex min-h-7 items-center gap-2">
			<h2 id={heading} class="font-medium">{title}</h2>
			{#if meta}<span class="text-muted-foreground tabular-nums">{meta}</span>{/if}
			{#if actions}<div class="ml-auto flex items-center gap-2">{@render actions()}</div>{/if}
		</div>
		{#if description}<p class="text-muted-foreground">{description}</p>{/if}
	</div>
	<div class="divide-y rounded-lg border bg-card">{@render children()}</div>
</section>
