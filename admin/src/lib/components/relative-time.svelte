<script lang="ts">
	import { ago, stamp } from "#lib/format.ts";

	/** "3 minutes ago" (or, `precise`, the clock time for today and yesterday), with the exact time on hover. */
	let { at, precise = false }: { at: number | null; precise?: boolean } = $props();
</script>

{#if at === null}
	<span class="text-muted-foreground">never</span>
{:else}
	<time class="whitespace-nowrap" datetime={new Date(at).toISOString()} title={new Date(at).toLocaleString()}>{precise ? stamp(at) : ago(at)}</time>
{/if}
