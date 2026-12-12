<script lang="ts">
	import { scopedPath } from "#lib/guild.ts";
	import { createQuery } from "@tanstack/svelte-query";
	import { describe } from "#lib/activity.ts";
	import { queries } from "#lib/queries.ts";
	import { ScrollArea } from "#lib/components/ui/scroll-area/index.js";
	import { clock } from "#lib/format.ts";
	import { live } from "#lib/live.svelte.ts";
	import { TONE_TEXT } from "#lib/tones.ts";

	/** Newest first. */
	const events = $derived(live.activity.toReversed());
	/** People are named as everywhere else in the panel, not as Discord called them in the event. */
	const users = createQuery(() => queries.users());
	const names = $derived(new Map(users.data?.map((u) => [u.id, u.name])));
</script>

<ScrollArea class="max-h-96 [&>[data-slot=scroll-area-viewport]]:max-h-96">
	{#if events.length}
		<ol class="space-y-1 pr-3 text-sm" aria-label="Recent activity">
			{#each events as event (event.seq)}
				{@const line = describe(event, (id) => names.get(id))}
				<li class="flex items-center gap-2">
					<time class="shrink-0 text-xs text-muted-foreground tabular-nums" datetime={new Date(event.at).toISOString()}>{clock(event.at)}</time>
					<span class="size-1.5 shrink-0 rounded-full" style:background-color={line.dot ?? "transparent"} aria-hidden="true"></span>
					<a href={line.href && scopedPath(line.href)} class={["truncate hover:underline", line.tone && TONE_TEXT[line.tone]]}>
						{line.text}
					</a>
				</li>
			{/each}
		</ol>
	{:else}
		<p class="py-6 text-center text-sm text-muted-foreground">Nothing yet. Activity shows up here as it happens.</p>
	{/if}
</ScrollArea>
