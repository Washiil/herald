<script lang="ts">
	import type { DecreeSummary, InboundRow } from "$api";
	import EntityLink from "#lib/components/entity-link.svelte";
	import RelativeTime from "#lib/components/relative-time.svelte";
	import StatusBadge from "#lib/components/status-badge.svelte";
	import { usd } from "#lib/format.ts";
	import { timeline } from "#lib/timeline.ts";

	let { messages, decrees }: { messages: InboundRow[]; decrees: DecreeSummary[] } = $props();
	const items = $derived(timeline(messages, decrees));
</script>

{#snippet decreeLine(decree: DecreeSummary)}
	<span class="flex flex-wrap items-center gap-2">
		<EntityLink kind="decree" id={decree.id} />
		<StatusBadge kind="decree" status={decree.status} />
		<span class="text-muted-foreground">{usd(decree.cost)}</span>
		{#if decree.outcome}<span class="truncate text-muted-foreground">{decree.outcome}</span>{/if}
	</span>
{/snippet}

<ol class="grid gap-3 text-sm" aria-label="Timeline">
	{#each items as item (`${item.kind}-${item.kind === "message" ? item.message.id : item.decree.id}`)}
		<li class="grid gap-1 border-l-2 pl-3">
			<span class="text-xs text-muted-foreground"><RelativeTime at={item.at} /></span>
			{#if item.kind === "message"}
				<span>
					<StatusBadge kind="handled" status={item.message.handled_as} />
					{item.message.is_dm ? "DM" : "mention"}: “{item.message.text}”
				</span>
				{#if item.decree}{@render decreeLine(item.decree)}{/if}
			{:else}
				<span>Decree “{item.decree.text}”</span>
				{@render decreeLine(item.decree)}
			{/if}
		</li>
	{:else}
		<li class="text-muted-foreground">Nothing yet.</li>
	{/each}
</ol>
