<script lang="ts">
	import type { Component, Snippet } from "svelte";
	import { cn } from "#lib/utils.js";

	/**
	 * What a page or pane shows when there's nothing in it yet: a small quiet icon, a heading, a line (`children`) on what
	 * goes here or what to do, and maybe `actions`.
	 */
	let {
		icon: Icon,
		title,
		children,
		actions,
		class: className,
	}: { icon?: Component; title: string; children?: Snippet; actions?: Snippet; class?: string } = $props();
</script>

<div class={cn("flex flex-col items-center justify-center gap-3 px-4 py-12 text-center", className)}>
	{#if Icon}<Icon class="size-5 text-faint" />{/if}
	<div class="grid max-w-sm gap-1">
		<p class="font-medium">{title}</p>
		{#if children}<p class="text-muted-foreground">{@render children()}</p>{/if}
	</div>
	{#if actions}<div class="flex flex-wrap justify-center gap-2">{@render actions()}</div>{/if}
</div>
