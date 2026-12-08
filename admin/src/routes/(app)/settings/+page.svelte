<script lang="ts">
	import { createQuery, useQueryClient } from "@tanstack/svelte-query";
	import type { AnyColumn } from "#lib/columns.ts";
	import { version } from "$app/env";
	import type { BlockChange, BlockedChannelsResponse, BlockRequest } from "$api";
	import { action } from "#lib/actions.svelte.ts";
	import { api } from "#lib/api.ts";
	import { when } from "#lib/columns.ts";
	import ConfirmDialog from "#lib/components/confirm-dialog.svelte";
	import DataTable from "#lib/components/data-table.svelte";
	import MonarchOnly from "#lib/components/monarch-only.svelte";
	import { Button } from "#lib/components/ui/button/index.js";
	import * as Card from "#lib/components/ui/card/index.js";
	import { renderSnippet } from "#lib/components/ui/data-table/index.js";
	import { Input } from "#lib/components/ui/input/index.js";
	import { Label } from "#lib/components/ui/label/index.js";
	import { queries } from "#lib/queries.ts";
	import { logout } from "#lib/session.ts";

	type Blocked = BlockedChannelsResponse[number];

	const client = useQueryClient();
	const blocked = createQuery(() => queries.blockedChannels());
	let channel = $state("");
	let unblocking = $state<Blocked | null>(null);
	let confirming = $state(false);

	const block = action({
		run: (query: string) => api.send<BlockChange>("POST", "/api/channels/blocked", { channel: query } satisfies BlockRequest),
		affects: ["channels"],
		done: (c) => (c.changed ? `Blocked #${c.name ?? c.id}.` : `#${c.name ?? c.id} was already blocked.`),
	});
	const unblock = action({
		run: (id: string) => api.send<BlockChange>("DELETE", `/api/channels/blocked/${id}`),
		affects: ["channels"],
		done: (c) => `Unblocked #${c.name ?? c.id}.`,
	});

	function submit(event: SubmitEvent) {
		event.preventDefault();
		block.mutate(channel.trim(), { onSuccess: () => (channel = "") });
	}

	const columns: AnyColumn<Blocked>[] = [
		{ id: "channel", header: "Channel", cell: ({ row }) => (row.original.name ? `#${row.original.name}` : row.original.channel_id) },
		{ accessorKey: "channel_id", header: "Id" },
		when("added_at", "Blocked"),
		{ id: "actions", header: "", cell: ({ row }) => renderSnippet(unblockButton, row.original) },
	];
</script>

{#snippet unblockButton(row: Blocked)}
	<MonarchOnly>
		<Button
			size="sm"
			variant="ghost"
			onclick={() => {
				unblocking = row;
				confirming = true;
			}}>Unblock</Button
		>
	</MonarchOnly>
{/snippet}

<div class="grid max-w-3xl gap-4">
	<Card.Root>
		<Card.Header>
			<Card.Title>Blocked channels</Card.Title>
			<Card.Description>Herald stays out of these: it ignores commands there, and no task or call may read or act in them.</Card.Description>
		</Card.Header>
		<Card.Content class="grid gap-4">
			<MonarchOnly>
				<form class="flex items-end gap-2" onsubmit={submit}>
					<div class="grid flex-1 gap-1">
						<Label for="channel">Block a channel</Label>
						<Input id="channel" placeholder="#general, a <#mention> or an id" bind:value={channel} />
					</div>
					<Button type="submit" disabled={block.isPending || !channel.trim()}>Block</Button>
				</form>
			</MonarchOnly>
			<DataTable label="blocked channels" data={blocked.data} error={blocked.error} {columns} empty="No channels are blocked." />
		</Card.Content>
	</Card.Root>

	<Card.Root>
		<Card.Header><Card.Title>This panel</Card.Title></Card.Header>
		<Card.Content class="grid gap-3 text-sm">
			<p>Build <span class="font-mono">{version}</span></p>
			<Button variant="outline" class="justify-self-start" onclick={() => logout(client)}>Log out</Button>
		</Card.Content>
	</Card.Root>
</div>

<ConfirmDialog
	bind:open={confirming}
	title={`Unblock ${unblocking?.name ? `#${unblocking.name}` : unblocking?.channel_id}?`}
	description="Herald may then read, post and act in it again, and so may tasks."
	confirm="Unblock"
	onconfirm={() => unblocking && unblock.mutate(unblocking.channel_id)}
/>
