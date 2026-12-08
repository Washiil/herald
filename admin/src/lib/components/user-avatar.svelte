<script lang="ts">
	import { Avatar } from "bits-ui";
	import type { SessionUser } from "$api";
	import { initials } from "#lib/people.ts";
	import { cn } from "#lib/utils.js";

	/** A person's picture, or their initials while it loads, if they have none, or if it won't load. */
	let { user, class: className }: { user: Pick<SessionUser, "name" | "avatar">; class?: string } = $props();
</script>

<Avatar.Root class={cn("flex size-8 shrink-0 overflow-hidden rounded-full", className)}>
	{#if user.avatar}
		<Avatar.Image src={user.avatar} alt="" referrerpolicy="no-referrer" class="size-full object-cover" />
	{/if}
	<Avatar.Fallback class="flex size-full items-center justify-center bg-muted text-xs font-medium">{initials(user.name)}</Avatar.Fallback>
</Avatar.Root>
