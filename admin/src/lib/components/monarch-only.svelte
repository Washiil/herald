<script lang="ts">
	import type { Snippet } from "svelte";
	import { session } from "#lib/session.ts";

	/**
	 * What only the monarch may use: every control that changes something that isn't a courtier's own (the court, blocked
	 * channels, settings, statuses) sits inside one of these; what changes a task sits in CanChange instead. Herald refuses a
	 * courtier's changes anyway, so this only spares them the refusals. A courtier sees `fallback`, or nothing.
	 */
	let { children, fallback }: { children: Snippet; fallback?: Snippet } = $props();
</script>

{#if session.isMonarch}
	{@render children()}
{:else}
	{@render fallback?.()}
{/if}
