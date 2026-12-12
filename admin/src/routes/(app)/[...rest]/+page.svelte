<script lang="ts">
	import { scopedPath } from "#lib/guild.ts";
	import SearchX from "@lucide/svelte/icons/search-x";
	import EmptyState from "#lib/components/empty-state.svelte";
	import { Button } from "#lib/components/ui/button/index.js";

	/** Any address in the panel that names no page. */
</script>

<EmptyState icon={SearchX} title="No such page" class="py-24">
	Nothing in the panel lives at this address.
	{#snippet actions()}<Button variant="outline" href={scopedPath("/")}>Back to the overview</Button>{/snippet}
</EmptyState>
