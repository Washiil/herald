<script lang="ts">
	import { ago } from "#lib/format.ts";

	/** "3 minutes ago", with the exact time on hover. */
	let { at }: { at: number | null } = $props();
</script>

{#if at === null}
	<span class="text-muted-foreground">never</span>
{:else}
	<time class="whitespace-nowrap" datetime={new Date(at).toISOString()} title={new Date(at).toLocaleString()}>{ago(at)}</time>
{/if}
