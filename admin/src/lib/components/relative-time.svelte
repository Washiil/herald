<script lang="ts">
	import { ago, stamp } from "#lib/format.ts";
	import { time } from "#lib/time.svelte.ts";

	/** "3 minutes ago" (or, `precise`, the clock time for today and yesterday), with the exact time on hover; it keeps up as time passes. */
	let { at, precise = false }: { at: number | null; precise?: boolean } = $props();
</script>

{#if at === null}
	<span class="text-muted-foreground">never</span>
{:else}
	<time class="whitespace-nowrap" datetime={new Date(at).toISOString()} title={new Date(at).toLocaleString()}>{precise ? stamp(at, new Date(time.now)) : ago(at, time.now)}</time>
{/if}
