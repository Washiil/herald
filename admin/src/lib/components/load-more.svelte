<script lang="ts">
	import { Button } from "#lib/components/ui/button/index.js";

	/** The "Load more" button under a list paged by Herald. */
	let { query }: { query: { hasNextPage: boolean; isFetchingNextPage: boolean; fetchNextPage: () => unknown; data: unknown } } = $props();
</script>

{#if query.hasNextPage}
	<Button variant="outline" class="justify-self-center" disabled={query.isFetchingNextPage} onclick={() => query.fetchNextPage()}>
		{query.isFetchingNextPage ? "Loading…" : "Load more"}
	</Button>
{:else if query.data}
	<p class="justify-self-center text-xs text-muted-foreground">That's everything.</p>
{/if}
