<script lang="ts">
	import type { Snippet } from "svelte";
	import { isExternal, safeHref } from "#lib/links.ts";

	/** A link in Claude's answer: followed only if safeHref allows it, else shown as text with its address. */
	let { href, title, children }: { href?: unknown; title?: string; children?: Snippet } = $props();
	const safe = $derived(safeHref(href));
	const external = $derived(safe !== null && isExternal(safe));
</script>

{#if safe}
	<a href={safe} {title} target={external ? "_blank" : undefined} rel={external ? "noopener noreferrer" : undefined}>{@render children?.()}</a>
{:else}
	<span>{@render children?.()} <span class="text-muted-foreground">({String(href ?? "")})</span></span>
{/if}
