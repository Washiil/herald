<script lang="ts">
	import Eye from "@lucide/svelte/icons/eye";
	import { Button } from "#lib/components/ui/button/index.js";
	import UserAvatar from "#lib/components/user-avatar.svelte";
	import { session } from "#lib/session.ts";
	import { stopViewing } from "#lib/switch.ts";

	/** The top bar's reminder that the monarch is viewing the panel as a courtier, read only, and the way back. */
	const viewed = $derived(session.user!);
</script>

<div
	class="flex min-w-0 items-center gap-2 rounded-md border border-brand/30 bg-brand/8 py-0.5 pr-0.5 pl-2 text-xs"
	role="status"
	title={`You're seeing the panel as ${viewed.name} does. Nothing can be changed meanwhile.`}
>
	<Eye class="size-3.5 shrink-0 text-brand" />
	<span class="hidden text-muted-foreground sm:inline">Viewing as</span>
	<UserAvatar user={viewed} class="size-4 text-[8px]" />
	<span class="max-w-32 truncate font-medium">{viewed.name}</span>
	<span class="hidden text-faint lg:inline">· read only</span>
	<Button variant="ghost" size="xs" onclick={() => stopViewing()}>Stop</Button>
</div>
