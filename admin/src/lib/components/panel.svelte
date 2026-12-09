<script lang="ts">
	import ArrowRight from "@lucide/svelte/icons/arrow-right";
	import type { Snippet } from "svelte";
	import type { ClassValue } from "svelte/elements";

	/**
	 * A titled box on a dashboard: a header with its title, a quiet line beside it (a count, a period), anything else
	 * the header needs (`extra`, e.g. a badge) and a link to the page with all of it; then its content.
	 */
	let {
		title,
		meta,
		link,
		extra,
		children,
		class: className,
	}: {
		title: string;
		meta?: string;
		link?: { href: string; label: string };
		extra?: Snippet;
		children: Snippet;
		class?: ClassValue;
	} = $props();
</script>

<section class={["flex min-w-0 flex-col rounded-lg border bg-card", className]} aria-label={title}>
	<header class="flex h-11 shrink-0 items-center gap-2 border-b px-4">
		<h2 class="font-medium">{title}</h2>
		{#if meta}<span class="truncate text-muted-foreground tabular-nums">{meta}</span>{/if}
		{@render extra?.()}
		{#if link}
			<a href={link.href} class="ml-auto inline-flex shrink-0 items-center gap-1 text-muted-foreground hover:text-foreground">
				{link.label}
				<ArrowRight class="size-3.5" />
			</a>
		{/if}
	</header>
	{@render children()}
</section>
