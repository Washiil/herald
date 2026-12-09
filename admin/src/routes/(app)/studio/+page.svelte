<script lang="ts">
	import { page } from "$app/state";
	import Studio from "#lib/components/studio/studio.svelte";

	/** A new task, or `?task=` to work on an existing one. */
	const taskId = $derived(page.url.searchParams.get("task"));
</script>

{#key taskId}
	<Studio {taskId} />
{/key}
