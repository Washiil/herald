<script lang="ts">
	import { createQuery } from "@tanstack/svelte-query";
	import type { AnyColumn } from "#lib/columns.ts";
	import type { Role, UserSummary } from "$api";
	import { sortable, when } from "#lib/columns.ts";
	import DataTable from "#lib/components/data-table.svelte";
	import PageHeader from "#lib/components/page-header.svelte";
	import RelativeTime from "#lib/components/relative-time.svelte";
	import Segmented from "#lib/components/segmented.svelte";
	import { renderComponent } from "#lib/components/ui/data-table/index.js";
	import UserCell from "#lib/components/user-cell.svelte";
	import { count, usd } from "#lib/format.ts";
	import { queries } from "#lib/queries.ts";

	const users = createQuery(() => queries.users());
	let role = $state<Role | "all">("all");
	const shown = $derived(users.data?.filter((u) => role === "all" || u.role === role || (role === "courtier" && u.role === "monarch")));
	const tally = (r: Role) => users.data?.filter((u) => u.role === r).length;

	const columns: AnyColumn<UserSummary>[] = [
		{
			id: "name",
			accessorFn: (u) => u.name ?? u.id,
			header: sortable("Name"),
			cell: ({ row }) => renderComponent(UserCell, { id: row.original.id, name: row.original.name, avatar: row.original.avatar, role: row.original.role }),
		},
		{ accessorKey: "decrees", header: sortable("Decrees"), cell: ({ row }) => count(row.original.decrees), meta: { numeric: true } },
		{ accessorKey: "spend", header: sortable("Spend"), cell: ({ row }) => usd(row.original.spend), meta: { numeric: true } },
		{ accessorKey: "activeTasks", header: sortable("Active tasks"), meta: { numeric: true, minor: true } },
		{ ...when<UserSummary>("lastSeen", "Last seen"), meta: { minor: true } },
	];
</script>

<PageHeader>
	{#snippet meta()}{#if users.data}<span class="rounded-full bg-muted px-2 text-xs text-muted-foreground tabular-nums">{users.data.length}</span>{/if}{/snippet}
</PageHeader>

<DataTable label="users" data={shown} error={users.error} {columns} filterable href={(u) => `/users/${u.id}`} sorting={[{ id: "lastSeen", desc: true }]} empty="Nobody has written to Herald yet.">
	{#snippet card(u)}
		<div class="flex items-center justify-between gap-3">
			<UserCell id={u.id} name={u.name} avatar={u.avatar} role={u.role} size="md" />
			<span class="grid shrink-0 justify-items-end text-xs text-muted-foreground tabular-nums">
				<span>{count(u.decrees)} decrees · {usd(u.spend)}</span>
				<RelativeTime at={u.lastSeen} />
			</span>
		</div>
	{/snippet}
	{#snippet toolbar()}
		<Segmented
			label="Who"
			bind:value={role}
			options={[
				{ value: "all", label: "Everyone", count: users.data?.length },
				{ value: "courtier", label: "The court", count: (tally("courtier") ?? 0) + (tally("monarch") ?? 0) },
				{ value: "stranger", label: "Strangers", count: tally("stranger") },
			]}
		/>
	{/snippet}
</DataTable>
