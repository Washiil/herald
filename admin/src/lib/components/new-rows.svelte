<script lang="ts">
	import ArrowUp from "@lucide/svelte/icons/arrow-up";
	import { Button } from "#lib/components/ui/button/index.js";
	import { live } from "#lib/live.svelte.ts";
	import type { Topic } from "#lib/queries.ts";

	/**
	 * "3 new · show latest", above a list the reader paged through while new rows arrived. With a filter
	 * on, the count would include rows the filter hides, so it just says there's news.
	 */
	let { topic, filtered = false }: { topic: Topic; filtered?: boolean } = $props();
	const count = $derived(live.waiting[topic] ?? 0);

	function show() {
		live.showLatest(topic);
		window.scrollTo({ top: 0, behavior: "smooth" });
	}
</script>

{#if count}
	<Button size="sm" variant="secondary" class="justify-self-center rounded-full shadow" onclick={show}>
		<ArrowUp />
		{filtered ? "New activity" : `${count} new`} · show latest
	</Button>
{/if}
