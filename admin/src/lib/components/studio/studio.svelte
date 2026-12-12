<script lang="ts">
	import { scopedPath } from "#lib/guild.ts";
	import CircleAlert from "@lucide/svelte/icons/circle-alert";
	import { createQuery } from "@tanstack/svelte-query";
	import { untrack } from "svelte";
	import type { StudioSessionDetail } from "$api";
	import EmptyState from "#lib/components/empty-state.svelte";
	import Desk from "#lib/components/studio/desk.svelte";
	import { Button } from "#lib/components/ui/button/index.js";
	import { Skeleton } from "#lib/components/ui/skeleton/index.js";
	import { queries } from "#lib/queries.ts";
	import type { StudioVisit } from "#lib/studio/visit.svelte.ts";

	/**
	 * The Studio for one visit: the session it opened on, loaded afresh (its draft saves as it's typed, so a cached copy may be
	 * behind), or a new task's desk straight away. `failed` says why what was asked for couldn't be opened.
	 */
	let { visit, failed }: { visit: StudioVisit; failed?: string } = $props();
	const opened = untrack(() => visit.id);
	const session = createQuery(() => ({ ...queries.studioSession(opened ?? 0), enabled: opened !== null }));
	/** The session as the desk starts from it: taken once, so later refetches never reset what's being typed. */
	let start = $state<StudioSessionDetail | null>(null);
	$effect(() => {
		if (!start && session.isFetchedAfterMount && session.data) start = session.data;
	});
	const error = $derived(failed ?? (start ? undefined : session.error?.message));
</script>

{#if error}
	<EmptyState icon={CircleAlert} title="Couldn't open that in the Studio" class="flex-1">
		{error}
		{#snippet actions()}<Button href={scopedPath("/studio")} variant="outline">Start a new task</Button>{/snippet}
	</EmptyState>
{:else if opened === null || start}
	<Desk {visit} {start} />
{:else}
	<div class="grid flex-1 grid-cols-[3fr_4fr_3fr] gap-px bg-border" aria-label="Loading the session">
		{#each [0, 1, 2] as i (i)}<div class="bg-background p-4"><Skeleton class="h-24 w-full" /></div>{/each}
	</div>
{/if}
