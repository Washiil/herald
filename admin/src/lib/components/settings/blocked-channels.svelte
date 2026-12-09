<script lang="ts">
	import LoadError from "#lib/components/load-error.svelte";
	import Hash from "@lucide/svelte/icons/hash";
	import { createQuery } from "@tanstack/svelte-query";
	import type { BlockChange, BlockedChannelsResponse, BlockRequest } from "$api";
	import { action } from "#lib/actions.svelte.ts";
	import { api } from "#lib/api.ts";
	import ConfirmDialog from "#lib/components/confirm-dialog.svelte";
	import MonarchOnly from "#lib/components/monarch-only.svelte";
	import RelativeTime from "#lib/components/relative-time.svelte";
	import { Button } from "#lib/components/ui/button/index.js";
	import { Input } from "#lib/components/ui/input/index.js";
	import { Skeleton } from "#lib/components/ui/skeleton/index.js";
	import { queries } from "#lib/queries.ts";
	import SettingsGroup from "./settings-group.svelte";
	import SettingsRow from "./settings-row.svelte";

	/** Channels Herald stays out of: blocking one by name, mention or id (the monarch), and each one blocked. */
	type Blocked = BlockedChannelsResponse[number];

	const blocked = createQuery(() => queries.blockedChannels());
	let channel = $state("");
	let unblocking = $state<Blocked | null>(null);
	let confirming = $state(false);
	const channelName = (c: { name: string | null; id: string }) => (c.name ? `#${c.name}` : c.id);

	const block = action({
		run: (query: string) => api.send<BlockChange>("POST", "/api/channels/blocked", { channel: query } satisfies BlockRequest),
		affects: ["channels"],
		done: (c) => (c.changed ? `Blocked ${channelName(c)}.` : `${channelName(c)} was already blocked.`),
	});
	const unblock = action({
		run: (id: string) => api.send<BlockChange>("DELETE", `/api/channels/blocked/${id}`),
		affects: ["channels"],
		done: (c) => `Unblocked ${channelName(c)}.`,
	});

	function submit(event: SubmitEvent) {
		event.preventDefault();
		block.mutate(channel.trim(), { onSuccess: () => (channel = "") });
	}
</script>

<MonarchOnly>
	<SettingsGroup title="Block a channel">
		<SettingsRow label="Channel" description="A #name, a <#mention> or an id. Blocking a category covers its channels.">
			<form class="flex gap-2" onsubmit={submit}>
				<Input class="w-56" placeholder="#general" aria-label="Channel to block" bind:value={channel} />
				<Button type="submit" variant="outline" disabled={block.isPending || !channel.trim()}>Block</Button>
			</form>
		</SettingsRow>
	</SettingsGroup>
</MonarchOnly>

<SettingsGroup title="Blocked" meta={blocked.data ? String(blocked.data.length) : undefined}>
	{#if blocked.isError}
		<div class="p-3"><LoadError what="the blocked channels" error={blocked.error} retry={blocked.refetch} /></div>
	{:else if !blocked.data}
		<div class="p-4"><Skeleton class="h-16 w-full" /></div>
	{:else}
		{#each blocked.data as row (row.channel_id)}
			<div class="flex items-center gap-3 px-4 py-3">
				<Hash class="size-4 shrink-0 text-muted-foreground" />
				<div class="grid min-w-0 flex-1 gap-0.5">
					{#if row.name}
						<span class="truncate font-medium">#{row.name}</span>
					{:else}
						<span class="truncate text-muted-foreground">Unknown channel</span>
					{/if}
					<span class="truncate text-xs text-muted-foreground">
						<span class="font-mono">{row.channel_id}</span> · blocked <RelativeTime at={row.added_at} />
						{#if !row.seen}· Herald can't see it now{/if}
					</span>
				</div>
				<MonarchOnly>
					<Button
						size="sm"
						variant="ghost"
						class="text-destructive hover:bg-destructive/10 hover:text-destructive"
						onclick={() => {
							unblocking = row;
							confirming = true;
						}}>Unblock</Button
					>
				</MonarchOnly>
			</div>
		{:else}
			<p class="px-4 py-6 text-center text-muted-foreground">None: Herald may act anywhere it can see.</p>
		{/each}
	{/if}
</SettingsGroup>

<ConfirmDialog
	bind:open={confirming}
	title={`Unblock ${unblocking ? channelName({ name: unblocking.name, id: unblocking.channel_id }) : ""}?`}
	description="Herald may then read, post and act in it again, and so may tasks."
	confirm="Unblock"
	onconfirm={() => unblocking && unblock.mutate(unblocking.channel_id)}
/>
