<script lang="ts">
	import CircleAlert from "@lucide/svelte/icons/circle-alert";
	import { createQuery } from "@tanstack/svelte-query";
	import { untrack } from "svelte";
	import type { StudioSessionDetail } from "$api";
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
	<div class="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
		<span class="flex size-10 items-center justify-center rounded-2xl bg-muted text-muted-foreground"><CircleAlert class="size-5" /></span>
		<div class="grid max-w-sm gap-1">
			<p class="font-medium">Couldn't open that in the Studio</p>
			<p class="text-sm text-muted-foreground">{error}</p>
		</div>
		<Button href="/studio" variant="outline">Start a new task</Button>
	</div>
{:else if opened === null || start}
	<Desk {visit} {start} />
{:else}
	<div class="grid flex-1 grid-cols-[3fr_4fr_3fr] gap-px bg-border" aria-label="Loading the session">
		{#each [0, 1, 2] as i (i)}<div class="bg-background p-4"><Skeleton class="h-24 w-full" /></div>{/each}
	</div>
{/if}
