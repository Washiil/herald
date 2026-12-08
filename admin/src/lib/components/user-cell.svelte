<script lang="ts">
	import type { Role } from "$api";
	import StatusBadge from "./status-badge.svelte";

	/** A user as a link to their page, by name if known, with their role. */
	let { id, name, role }: { id: string | null; name?: string | null; role?: Role } = $props();
</script>

{#if id}
	<span class="inline-flex items-center gap-1.5">
		<a class="hover:underline" href={`/users/${id}`}>{name ?? id}</a>
		{#if role}<StatusBadge kind="role" status={role} />{/if}
	</span>
{:else}
	<span class="text-muted-foreground">unknown</span>
{/if}
