<script lang="ts">
	import Construction from "@lucide/svelte/icons/construction";
	import { page } from "$app/state";
	import { pageOf } from "#lib/nav.ts";

	// Pages still to come show this; anything else is a page that doesn't exist.
	const planned = $derived(pageOf(page.url.pathname));
</script>

<div class="flex flex-col items-center gap-2 py-24 text-center text-muted-foreground">
	<Construction class="size-8" />
	{#if planned && planned.href !== "/"}
		<p class="text-lg font-medium text-foreground">
			{planned.href === page.url.pathname ? `${planned.title} is coming soon` : `${planned.title} pages of their own are coming soon`}
		</p>
		{#if planned.ready && planned.href !== page.url.pathname}<a class="underline" href={planned.href}>Back to {planned.title}</a>{/if}
	{:else}
		<p class="text-lg font-medium text-foreground">No such page</p>
		<a class="underline" href="/">Back to the overview</a>
	{/if}
</div>
