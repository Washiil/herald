<script lang="ts">
	import * as Card from "#lib/components/ui/card/index.js";
	import { Skeleton } from "#lib/components/ui/skeleton/index.js";

	let { label, value, hint }: { label: string; value: string | undefined; hint?: string } = $props();
</script>

<Card.Root class="gap-1 py-4">
	<Card.Header class="px-4">
		<Card.Description>{label}</Card.Description>
		{#if value === undefined}
			<Skeleton class="h-7 w-20" />
		{:else}
			<Card.Title class="text-2xl tabular-nums">{value}</Card.Title>
		{/if}
	</Card.Header>
	{#if hint}<Card.Content class="px-4 text-xs text-muted-foreground">{hint}</Card.Content>{/if}
</Card.Root>
