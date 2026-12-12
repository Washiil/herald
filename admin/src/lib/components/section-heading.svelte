<script lang="ts">
	import { scopedPath } from "#lib/guild.ts";
	import ArrowRight from "@lucide/svelte/icons/arrow-right";
	import type { Snippet } from "svelte";

	/** A heading over a section of a page that isn't in a box: its title, how many it holds, and a link or controls on the right. */
	let { title, count, link, children }: { title: string; count?: number; link?: { href: string; label: string }; children?: Snippet } = $props();
</script>

<div class="flex min-h-8 flex-wrap items-center gap-x-2 gap-y-2">
	<h2 class="text-[14px] font-medium">{title}</h2>
	{#if count !== undefined}<span class="text-muted-foreground tabular-nums">{count}</span>{/if}
	<div class="ml-auto flex items-center gap-2">
		{@render children?.()}
		{#if link}
			<a href={scopedPath(link.href)} class="inline-flex items-center gap-1 text-muted-foreground hover:text-foreground">{link.label} <ArrowRight class="size-3.5" /></a>
		{/if}
	</div>
</div>
