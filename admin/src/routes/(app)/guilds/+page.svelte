<script lang="ts">
	import Lock from "@lucide/svelte/icons/lock";
	import { createQuery } from "@tanstack/svelte-query";
	import EmptyState from "#lib/components/empty-state.svelte";
	import GuildCard from "#lib/components/guild-card.svelte";
	import LoadError from "#lib/components/load-error.svelte";
	import MonarchOnly from "#lib/components/monarch-only.svelte";
	import PageHeader from "#lib/components/page-header.svelte";
	import StatCard from "#lib/components/stat-card.svelte";
	import StatRow from "#lib/components/stat-row.svelte";
	import { Skeleton } from "#lib/components/ui/skeleton/index.js";
	import { count, usd } from "#lib/format.ts";
	import { guildId } from "#lib/guild.ts";
	import { queries } from "#lib/queries.ts";
	import { session } from "#lib/session.ts";

	/**
	 * The monarch's view of every server Herald is in, each with its own worker: how many run, the servers' tasks, decrees
	 * and spend added up; then each server's card, to open it or start, stop or restart its worker. Kept fresh by polling, as
	 * no one server's event stream speaks for the others.
	 */
	const overview = createQuery(() => ({ ...queries.fleetOverview(), enabled: session.isMonarch }));
	const guilds = $derived(overview.data ?? []);
	const summaries = $derived(guilds.flatMap((g) => (g.summary ? [g.summary] : [])));
	const sum = (pick: (s: (typeof summaries)[number]) => number) => summaries.reduce((total, s) => total + pick(s), 0);
	const running = $derived(guilds.filter((g) => g.status === "running").length);
	const down = $derived(guilds.length - running);
	const failing = $derived(sum((s) => s.tasks.failing));
	const failed = $derived(sum((s) => s.decrees.failed));
</script>

<MonarchOnly>
	<PageHeader />
	{#if overview.isError}
		<LoadError what="the servers" error={overview.error} retry={overview.refetch} />
	{:else if !overview.data}
		<Skeleton class="mb-6 h-28 w-full" />
		<div class="grid gap-3 lg:grid-cols-2">
			<Skeleton class="h-56 w-full" />
			<Skeleton class="h-56 w-full" />
		</div>
	{:else}
		<div class="mb-6">
			<StatRow label="Every server">
				<StatCard label="Workers running" value={`${count(running)} of ${count(guilds.length)}`}>
					{#snippet hint()}<span class={down ? "text-warning" : undefined}>{down ? `${count(down)} not running` : "All running"}</span>{/snippet}
				</StatCard>
				<StatCard label="Active tasks" value={count(sum((s) => s.tasks.active))}>
					{#snippet hint()}<span class={failing ? "text-destructive" : undefined}>{failing ? `${count(failing)} failing` : "None failing"}</span>{/snippet}
				</StatCard>
				<StatCard label="Decrees, 24h" value={count(sum((s) => s.decrees.decrees))}>
					{#snippet hint()}<span class={failed ? "text-destructive" : undefined}>{failed ? `${count(failed)} failed` : "None failed"}</span>{/snippet}
				</StatCard>
				<StatCard label="Spend today" value={usd(sum((s) => s.spend.today))}>
					{#snippet hint()}{usd(sum((s) => s.spend.lastSevenDays))} in 7 days{#if down}, running servers only{/if}{/snippet}
				</StatCard>
			</StatRow>
		</div>
		<section aria-label="Servers" class="grid gap-3 lg:grid-cols-2">
			{#each guilds as guild (guild.id)}
				<GuildCard {guild} current={guild.id === guildId} />
			{:else}
				<EmptyState title="Herald isn't in any server" class="lg:col-span-2">Invite it to one, and it shows up here.</EmptyState>
			{/each}
		</section>
	{/if}
	{#snippet fallback()}
		<EmptyState icon={Lock} title="The monarch's page" class="py-24">Only the monarch sees every server Herald is in, and starts or stops them.</EmptyState>
	{/snippet}
</MonarchOnly>
