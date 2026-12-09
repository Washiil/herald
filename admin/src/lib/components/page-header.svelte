<script lang="ts">
	import type { Snippet } from "svelte";
	import { page } from "$app/state";
	import { pageOf } from "#lib/nav.ts";

	/**
	 * The top of every page: its title (the page's own from nav.ts unless given), a line saying what it's for,
	 * and the page's actions on the right. `meta` goes beside the title (a count, a badge).
	 */
	let {
		title,
		description,
		meta,
		actions,
		leading,
	}: { title?: string; description?: string | null; meta?: Snippet; actions?: Snippet; leading?: Snippet } = $props();
	const current = $derived(pageOf(page.url.pathname));
</script>

<header class="mb-6 flex flex-col gap-3 sm:flex-row sm:items-start sm:gap-4">
	<div class="flex min-w-0 flex-1 items-center gap-4">
		{@render leading?.()}
		<div class="grid min-w-0 flex-1 gap-1">
			<div class="flex flex-wrap items-center gap-x-2 gap-y-1">
				<h1 class="text-2xl font-semibold tracking-tight wrap-anywhere">{title ?? current?.title}</h1>
				{@render meta?.()}
			</div>
			{#if description !== null && (description ?? current?.description)}
				<p class="text-sm text-muted-foreground">{description ?? current?.description}</p>
			{/if}
		</div>
	</div>
	{#if actions}<div class="flex flex-wrap items-center gap-2">{@render actions()}</div>{/if}
</header>
