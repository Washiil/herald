<script lang="ts">
	import { createInfiniteQuery } from "@tanstack/svelte-query";
	import type { AnyColumn } from "#lib/columns.ts";
	import type { HandledAs, InboxResponse } from "$api";
	import { BADGES } from "#lib/badges.ts";
	import { when } from "#lib/columns.ts";
	import DataTable from "#lib/components/data-table.svelte";
	import EntityLink from "#lib/components/entity-link.svelte";
	import LoadMore from "#lib/components/load-more.svelte";
	import NewRows from "#lib/components/new-rows.svelte";
	import StatusBadge from "#lib/components/status-badge.svelte";
	import Truncated from "#lib/components/truncated.svelte";
	import { renderComponent } from "#lib/components/ui/data-table/index.js";
	import { Input } from "#lib/components/ui/input/index.js";
	import * as Select from "#lib/components/ui/select/index.js";
	import UserCell from "#lib/components/user-cell.svelte";
	import { type InboxFilter, queries } from "#lib/queries.ts";

	const KINDS = { all: "DMs and mentions", dm: "DMs", mention: "Mentions" } as const;
	const HANDLED = Object.keys(BADGES.handled) as HandledAs[];

	let kind = $state<keyof typeof KINDS>("all");
	let handled = $state<HandledAs | "all">("all");
	let userInput = $state("");
	let userId = $state("");

	const filter = $derived<InboxFilter>({
		isDm: kind === "all" ? undefined : kind === "dm",
		handledAs: handled === "all" ? undefined : handled,
		userId: userId || undefined,
	});
	const inbox = createInfiniteQuery(() => queries.inbox(filter));
	const rows = $derived(inbox.data?.pages.flat());

	const columns: AnyColumn<InboxResponse[number]>[] = [
		when("at", "When"),
		{ accessorKey: "user_name", header: "From", cell: ({ row }) => renderComponent(UserCell, { id: row.original.user_id, name: row.original.user_name }) },
		{ id: "where", header: "Where", cell: ({ row }) => (row.original.is_dm ? "DM" : `#${row.original.channelName ?? row.original.channel_id}`) },
		{ accessorKey: "text", header: "Message", cell: ({ row }) => renderComponent(Truncated, { text: row.original.text }) },
		{ accessorKey: "handled_as", header: "Handled as", cell: ({ row }) => renderComponent(StatusBadge, { kind: "handled", status: row.original.handled_as }) },
		{
			accessorKey: "command_id",
			header: "Decree",
			cell: ({ row }) => (row.original.command_id === null ? "" : renderComponent(EntityLink, { kind: "decree", id: row.original.command_id })),
		},
	];

	function applyUser(event: SubmitEvent) {
		event.preventDefault();
		userId = userInput.trim();
	}
</script>

<div class="grid gap-3">
	<div class="flex flex-wrap items-center gap-2">
		<Select.Root type="single" bind:value={kind}>
			<Select.Trigger class="w-44" aria-label="Kind of message">{KINDS[kind]}</Select.Trigger>
			<Select.Content>
				{#each Object.entries(KINDS) as [value, label] (value)}<Select.Item {value} {label} />{/each}
			</Select.Content>
		</Select.Root>
		<Select.Root type="single" bind:value={handled}>
			<Select.Trigger class="w-44" aria-label="Handled as">{handled === "all" ? "However handled" : BADGES.handled[handled].label}</Select.Trigger>
			<Select.Content>
				<Select.Item value="all" label="However handled" />
				{#each HANDLED as value (value)}<Select.Item {value} label={BADGES.handled[value].label} />{/each}
			</Select.Content>
		</Select.Root>
		<form class="flex gap-2" onsubmit={applyUser}>
			<Input class="w-56" placeholder="User id, then Enter" aria-label="Only messages from this user id" bind:value={userInput} />
		</form>
	</div>
	<NewRows topic="inbox" filtered={kind !== "all" || handled !== "all" || !!userId} />
	<DataTable label="the inbox" data={rows} error={inbox.error} {columns} empty="No messages match.">
		{#snippet footer()}<LoadMore query={inbox} />{/snippet}
	</DataTable>
</div>
