<script lang="ts">
	import { untrack } from "svelte";
	import { page } from "$app/state";
	import Studio from "#lib/components/studio/studio.svelte";
	import { StudioVisit } from "#lib/studio/visit.svelte.ts";
	import { namedSession, newKind } from "#lib/studio/visit.ts";
	import type { PageProps } from "./$types";

	/**
	 * /studio for a new task (/studio?kind=order for a new order), /studio/<session> for a saved one (and ?task=<id> or
	 * ?order=<name> to open one, see +page.ts).
	 */
	let { data }: PageProps = $props();
	const id = $derived(namedSession(page.params.session));
	const kind = $derived(newKind(page.url.searchParams.get("kind")));
	let shown: StudioVisit | undefined;
	/** A new visit whenever the URL names a session other than the one on screen (not when the Studio starts one itself). */
	const visit = $derived.by(() => {
		const [target, asked] = [id, kind];
		return (shown = untrack(() => StudioVisit.for(target, asked, shown)));
	});
</script>

{#key visit}
	<Studio {visit} failed={data.failed} />
{/key}
