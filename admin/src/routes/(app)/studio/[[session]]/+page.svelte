<script lang="ts">
	import { untrack } from "svelte";
	import { page } from "$app/state";
	import Studio from "#lib/components/studio/studio.svelte";
	import { StudioVisit } from "#lib/studio/visit.svelte.ts";
	import { namedSession } from "#lib/studio/visit.ts";
	import type { PageProps } from "./$types";

	/** /studio for a new task, /studio/<session> for a saved one (and ?task=<id> to open a task, see +page.ts). */
	let { data }: PageProps = $props();
	const id = $derived(namedSession(page.params.session));
	let shown: StudioVisit | undefined;
	/** A new visit whenever the URL names a session other than the one on screen (not when the Studio starts one itself). */
	const visit = $derived.by(() => {
		const target = id;
		return (shown = untrack(() => StudioVisit.for(target, shown)));
	});
</script>

{#key visit}
	<Studio {visit} failed={data.failed} />
{/key}
