<script lang="ts">
	import Check from "@lucide/svelte/icons/check";
	import ChevronDown from "@lucide/svelte/icons/chevron-down";
	import Plus from "@lucide/svelte/icons/plus";
	import RotateCcwClock from "@lucide/svelte/icons/rotate-ccw-clock";
	import Trash from "@lucide/svelte/icons/trash";
	import { createQuery } from "@tanstack/svelte-query";
	import { goto } from "$app/navigation";
	import ConfirmDialog from "#lib/components/confirm-dialog.svelte";
	import { Button } from "#lib/components/ui/button/index.js";
	import * as DropdownMenu from "#lib/components/ui/dropdown-menu/index.js";
	import { Skeleton } from "#lib/components/ui/skeleton/index.js";
	import UserAvatar from "#lib/components/user-avatar.svelte";
	import { ago, usd } from "#lib/format.ts";
	import { queries } from "#lib/queries.ts";
	import { session } from "#lib/session.ts";

	/**
	 * The Studio's sessions, touched last first: open one, start a new task, or delete the one open (`current`, null for none
	 * yet). A courtier has only their own; the monarch has everyone's, each but their own named with whose it is.
	 */
	let { current, ondelete }: { current: number | null; ondelete: () => void } = $props();
	let open = $state(false);
	let deleting = $state(false);
	// Fetched only while open, and afresh each time it opens (the query is stale at once), so the order and titles are current.
	const sessions = createQuery(() => ({ ...queries.studioSessions(), enabled: open }));
</script>

<DropdownMenu.Root bind:open>
	<DropdownMenu.Trigger>
		{#snippet child({ props })}
			<Button {...props} variant="outline" size="sm" class="shrink-0 gap-1 px-2 text-xs" aria-label="Sessions" title={session.isMonarch ? "The court's Studio sessions" : "Your Studio sessions"}>
				<RotateCcwClock /><span class="hidden sm:inline">Sessions</span><ChevronDown class="size-3.5 opacity-60" />
			</Button>
		{/snippet}
	</DropdownMenu.Trigger>
	<DropdownMenu.Content align="end" class="w-80 max-w-[calc(100vw-1rem)]">
		<DropdownMenu.Item onSelect={() => goto("/studio")}><Plus /> New task</DropdownMenu.Item>
		<DropdownMenu.Separator />
		<DropdownMenu.Label class="text-xs font-normal text-muted-foreground">Recent</DropdownMenu.Label>
		<div class="max-h-[min(24rem,60svh)] overflow-y-auto">
			{#if sessions.isError}
				<p class="px-2 py-1.5 text-sm text-destructive">{sessions.error.message}</p>
			{:else if !sessions.data}
				<div class="grid gap-1.5 p-2">
					<Skeleton class="h-8" /><Skeleton class="h-8" /><Skeleton class="h-8" />
				</div>
			{:else}
				{#each sessions.data as s (s.id)}
					<DropdownMenu.Item onSelect={() => goto(`/studio/${s.id}`)} class="items-start">
						<Check class={["mt-0.5", s.id !== current && "invisible"]} />
						<span class="grid min-w-0 flex-1 gap-0.5">
							<span class={["truncate", !s.title && "text-muted-foreground italic"]}>{s.title || "Untitled task"}</span>
							<span class="flex gap-1.5 text-xs text-muted-foreground">
								{#if s.owner.id !== session.user?.id}
									<span class="flex min-w-0 items-center gap-1" title="Whose session it is">
										<UserAvatar user={{ name: s.owner.name ?? s.owner.id, avatar: s.owner.avatar }} class="size-3.5 text-[7px]" />
										<span class="truncate">{s.owner.name ?? s.owner.id}</span>
									</span>·
								{/if}
								{#if s.task_id}<span class="font-mono">{s.task_id}</span>·{/if}
								<span>{ago(s.updated_at)}</span>
								{#if s.messages}·<span>{s.messages} message{s.messages === 1 ? "" : "s"}, {usd(s.cost)}</span>{/if}
							</span>
						</span>
					</DropdownMenu.Item>
				{:else}
					<p class="px-2 py-1.5 text-sm text-muted-foreground">No sessions yet. Type in the Studio and one is kept.</p>
				{/each}
			{/if}
		</div>
		{#if current !== null && !session.viewingAs}
			<DropdownMenu.Separator />
			<DropdownMenu.Item variant="destructive" onSelect={() => (deleting = true)}><Trash /> Delete this session</DropdownMenu.Item>
		{/if}
	</DropdownMenu.Content>
</DropdownMenu.Root>

<ConfirmDialog
	bind:open={deleting}
	title="Delete this session?"
	description="Its draft and chat go for good. Its task, if it has one, keeps running as it is."
	confirm="Delete the session"
	onconfirm={ondelete}
/>
