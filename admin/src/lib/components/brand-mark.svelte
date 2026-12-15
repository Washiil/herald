<script lang="ts">
	import { createQuery } from "@tanstack/svelte-query";
	import { Avatar } from "bits-ui";
	import favicon from "#lib/assets/favicon.svg";
	import { queries } from "#lib/queries.ts";
	import { cn } from "#lib/utils.js";

	/** Herald's mark: its own picture on Discord, or the favicon's trumpet until that's known (or if it has none, or it won't load). */
	let { class: className }: { class?: string } = $props();
	const bot = createQuery(() => queries.bot());
</script>

<Avatar.Root class={cn("flex size-8 shrink-0 overflow-hidden rounded-lg", className)}>
	{#if bot.data?.avatar}
		<Avatar.Image src={bot.data.avatar} alt="" referrerpolicy="no-referrer" class="size-full object-cover" />
	{/if}
	<Avatar.Fallback class="size-full"><img src={favicon} alt="" class="size-full" /></Avatar.Fallback>
</Avatar.Root>
