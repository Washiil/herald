<script lang="ts">
	import LoadError from "#lib/components/load-error.svelte";
	import ChevronRight from "@lucide/svelte/icons/chevron-right";
	import Lock from "@lucide/svelte/icons/lock";
	import UserPlus from "@lucide/svelte/icons/user-plus";
	import { createQuery } from "@tanstack/svelte-query";
	import type { UserSummary } from "$api";
	import AppointDialog from "#lib/components/appoint-dialog.svelte";
	import CourtActions from "#lib/components/court-actions.svelte";
	import MonarchOnly from "#lib/components/monarch-only.svelte";
	import RelativeTime from "#lib/components/relative-time.svelte";
	import StatusBadge from "#lib/components/status-badge.svelte";
	import { Button } from "#lib/components/ui/button/index.js";
	import * as Collapsible from "#lib/components/ui/collapsible/index.js";
	import { Skeleton } from "#lib/components/ui/skeleton/index.js";
	import UserCell from "#lib/components/user-cell.svelte";
	import { count, usd } from "#lib/format.ts";
	import { powersRead } from "#lib/powers.ts";
	import { queries } from "#lib/queries.ts";
	import CourtierPowers from "./courtier-powers.svelte";
	import SettingsGroup from "./settings-group.svelte";

	/**
	 * Who may command Herald: the monarch, then each courtier with what they've done and the powers granted them (opened
	 * under their row), renamed, removed or granted powers by the monarch.
	 */
	const users = createQuery(() => queries.users());
	const offered = createQuery(() => queries.powers());
	/** The monarch first, then courtiers by when they joined. */
	const court = $derived(
		(users.data ?? [])
			.filter((u) => u.role !== "stranger")
			.toSorted((a, b) => (a.role === "monarch" ? -1 : b.role === "monarch" ? 1 : (a.courtSince ?? 0) - (b.courtSince ?? 0))),
	);
	let appointing = $state(false);
	const plural = (n: number, noun: string) => `${count(n)} ${noun}${n === 1 ? "" : "s"}`;
</script>

{#snippet member(user: UserSummary)}
	<div class="grid min-w-0 flex-1 gap-0.5">
		<span class="flex min-w-0 items-center gap-2">
			<UserCell id={user.id} name={user.name} avatar={user.avatar} size="md" />
			<StatusBadge kind="role" status={user.role} />
		</span>
		<span class="pl-10 text-xs text-muted-foreground">
			{#if user.role === "monarch"}Rules the court{:else}Joined <RelativeTime at={user.courtSince} />{/if}
			· {plural(user.decrees, "decree")} · {usd(user.spend)} · {plural(user.activeTasks, "active task")}
			{#if user.role === "courtier" && offered.data}· {powersRead(offered.data, user.powers)}{/if}
		</span>
	</div>
{/snippet}

<SettingsGroup
	title="Members"
	meta={users.data ? String(court.length) : undefined}
	description="The monarch may grant each courtier extra powers, one by one (under Powers). A power holds in every server Herald is in, from the courtier's next Discord call: calls already queued still go out, so stop their task too when taking one away."
>
	{#snippet actions()}
		<MonarchOnly><Button variant="outline" size="sm" onclick={() => (appointing = true)}><UserPlus /> Appoint a courtier</Button></MonarchOnly>
	{/snippet}
	{#if users.isError}
		<div class="p-3"><LoadError what="the court" error={users.error} retry={users.refetch} /></div>
	{:else if !users.data}
		<div class="p-4"><Skeleton class="h-24 w-full" /></div>
	{:else}
		{#each court as user (user.id)}
			{#if user.role === "monarch"}
				<div class="flex items-center gap-3 px-4 py-3">
					{@render member(user)}
					<Lock class="size-4 shrink-0 text-faint" aria-label="The monarch can't be removed" />
				</div>
			{:else}
				<Collapsible.Root>
					<div class="flex items-center gap-3 px-4 py-3">
						{@render member(user)}
						<Collapsible.Trigger
							class="group flex shrink-0 items-center gap-1 text-muted-foreground hover:text-foreground"
							aria-label={`${user.name ?? user.id}'s powers`}
						>
							<ChevronRight class="size-4 transition-transform group-data-[state=open]:rotate-90" />Powers
						</Collapsible.Trigger>
						<div class="flex shrink-0 items-center gap-1"><CourtActions {user} compact /></div>
					</div>
					<Collapsible.Content class="border-t px-4 py-3 sm:pl-14"><CourtierPowers {user} /></Collapsible.Content>
				</Collapsible.Root>
			{/if}
		{/each}
		{#if court.length < 2}
			<p class="px-4 py-6 text-center text-muted-foreground">No courtiers yet: only the monarch commands Herald.</p>
		{/if}
	{/if}
</SettingsGroup>

<AppointDialog bind:open={appointing} />
