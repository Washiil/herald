<script lang="ts">
	import { ago, stamp } from "#lib/format.ts";
	import { time } from "#lib/time.svelte.ts";

	/**
	 * "3 minutes ago" (or, `precise`, the clock time for today and yesterday), with the exact time on hover; it keeps up as
	 * time passes. A time that isn't a date (bad data) says so rather than break the page.
	 */
	let { at, precise = false }: { at: number | null; precise?: boolean } = $props();
	const valid = $derived(at !== null && Number.isFinite(new Date(at).getTime()));
</script>

{#if at === null}
	<span class="text-muted-foreground">never</span>
{:else if !valid}
	<span class="text-muted-foreground">an unreadable time</span>
{:else}
	<time class="whitespace-nowrap" datetime={new Date(at).toISOString()} title={new Date(at).toLocaleString()}>{precise ? stamp(at, new Date(time.now)) : ago(at, time.now)}</time>
{/if}
