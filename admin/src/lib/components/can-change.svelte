<script lang="ts">
	import type { Snippet } from "svelte";
	import { session } from "#lib/session.ts";

	/**
	 * What only those who may change `task` may use (its owner, or the monarch: see session.mayChange): every control that
	 * changes a task sits inside one of these. Herald refuses anyone else's changes anyway, so this only spares them the
	 * refusals. Anyone else sees `fallback`, or nothing.
	 */
	let { task, children, fallback }: { task: { owner_id: string | null }; children: Snippet; fallback?: Snippet } = $props();
</script>

{#if session.mayChange(task)}
	{@render children()}
{:else}
	{@render fallback?.()}
{/if}
