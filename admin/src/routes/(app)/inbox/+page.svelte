<script lang="ts">
	import { scopedPath } from "#lib/guild.ts";
	import AtSign from "@lucide/svelte/icons/at-sign";
	import MessageCircle from "@lucide/svelte/icons/message-circle";
	import { createInfiniteQuery, createQuery } from "@tanstack/svelte-query";
	import type { HandledAs, InboxMessage } from "$api";
	import { BADGES } from "#lib/badges.ts";
	import LoadError from "#lib/components/load-error.svelte";
	import LoadMore from "#lib/components/load-more.svelte";
	import NewRows from "#lib/components/new-rows.svelte";
	import PageHeader from "#lib/components/page-header.svelte";
	import Segmented from "#lib/components/segmented.svelte";
	import StatusBadge from "#lib/components/status-badge.svelte";
	import * as Select from "#lib/components/ui/select/index.js";
	import { Skeleton } from "#lib/components/ui/skeleton/index.js";
	import UserAvatar from "#lib/components/user-avatar.svelte";
	import { byDay, dayHeading } from "#lib/days.ts";
	import { clock } from "#lib/format.ts";
	import { type InboxFilter, queries } from "#lib/queries.ts";
	import { TONE_BADGE } from "#lib/tones.ts";

	const KINDS = [
		{ value: "all", label: "All" },
		{ value: "dm", label: "DMs" },
		{ value: "mention", label: "Mentions" },
	] as const;
	const HANDLED = [{ value: "all", label: "However handled" }, ...(Object.keys(BADGES.handled) as HandledAs[]).map((value) => ({ value, label: BADGES.handled[value].label }))];

	let kind = $state<(typeof KINDS)[number]["value"]>("all");
	let handled = $state<HandledAs | "all">("all");
	/** Only messages from this person ("" for everyone). */
	let userId = $state("");

	const users = createQuery(() => queries.users());
	const person = $derived(users.data?.find((u) => u.id === userId));

	const filter = $derived<InboxFilter>({
		isDm: kind === "all" ? undefined : kind === "dm",
		handledAs: handled === "all" ? undefined : handled,
		userId: userId || undefined,
	});
	const inbox = createInfiniteQuery(() => queries.inbox(filter));
	const days = $derived(byDay(inbox.data?.pages.flat() ?? [], (m) => m.at));
	const filtered = $derived(kind !== "all" || handled !== "all" || !!userId);

	/** Where a message was sent: a DM, or a mention in a channel. */
	const where = (m: InboxMessage) => (m.is_dm ? "DM" : `#${m.channelName ?? m.channel_id}`);
</script>

<!-- What handled a message, as a badge that opens it: the decree it gave, or the task whose command it was. -->
{#snippet handledBy(href: string, what: string, id: string, title: string)}
	<a href={scopedPath(href)} class={["inline-flex h-5 items-center gap-1 rounded-sm border px-1.5 text-[11px] font-medium hover:opacity-80", TONE_BADGE.neutral]} {title}
		>{what} <span class="font-mono">{id}</span></a
	>
{/snippet}

<PageHeader />

<div class="mb-4 flex flex-wrap items-center gap-2">
	<Segmented label="Kind of message" options={KINDS} bind:value={kind} />
	<Select.Root type="single" bind:value={handled}>
		<Select.Trigger class="h-8 w-40" aria-label="Handled as">{HANDLED.find((h) => h.value === handled)?.label}</Select.Trigger>
		<Select.Content>
			{#each HANDLED as h (h.value)}<Select.Item value={h.value} label={h.label} />{/each}
		</Select.Content>
	</Select.Root>
	<Select.Root type="single" bind:value={userId}>
		<Select.Trigger class="h-8 w-48" aria-label="From whom">
			{#if person}
				<span class="flex min-w-0 items-center gap-2"><UserAvatar user={{ name: person.name ?? "?", avatar: person.avatar }} class="size-5 text-[9px]" /><span class="truncate">{person.name ?? person.id}</span></span>
			{:else}
				From anyone
			{/if}
		</Select.Trigger>
		<Select.Content>
			<Select.Item value="" label="From anyone" />
			{#each users.data ?? [] as u (u.id)}
				<Select.Item value={u.id} label={u.name ?? u.id}>
					<span class="flex min-w-0 items-center gap-2"><UserAvatar user={{ name: u.name ?? "?", avatar: u.avatar }} class="size-5 text-[9px]" /><span class="truncate">{u.name ?? u.id}</span></span>
				</Select.Item>
			{/each}
		</Select.Content>
	</Select.Root>
</div>

<NewRows topic="inbox" {filtered} />

{#if inbox.isError}
	<LoadError what="the inbox" error={inbox.error} retry={inbox.refetch} />
{:else if !inbox.data}
	<Skeleton class="h-96 w-full" />
{:else}
	<div class="grid gap-6">
		{#each days as group (group.day)}
			<section aria-label={dayHeading(group.day)} class="grid gap-2">
				<h2 class="sticky top-12 z-10 -mx-1 bg-background/90 px-1 py-1.5 text-xs font-medium text-muted-foreground backdrop-blur">
					{dayHeading(group.day)}
				</h2>
				<ol class="divide-y overflow-hidden rounded-lg border bg-card">
					{#each group.items as m (m.id)}
						<li class="flex gap-3 px-4 py-3">
							<a href={scopedPath(`/users/${m.user_id}`)} class="shrink-0"><UserAvatar user={{ name: m.from.name ?? m.user_name, avatar: m.from.avatar }} /></a>
							<div class="grid min-w-0 flex-1 gap-1">
								<div class="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
									<a href={scopedPath(`/users/${m.user_id}`)} class="font-medium hover:underline">{m.from.name ?? m.user_name}</a>
									{#if m.from.name && m.from.name !== m.user_name}<span class="text-xs text-muted-foreground" title="What Discord called them when they sent it">as {m.user_name}</span>{/if}
									<span class="flex items-center gap-1 text-xs text-muted-foreground">
										{#if m.is_dm}<MessageCircle class="size-3.5" />{:else}<AtSign class="size-3.5" />{/if}
										{where(m)}
									</span>
									<span class="ml-auto flex items-center gap-2">
										{#if m.command_id !== null}
											{@render handledBy(`/decrees/${m.command_id}`, "decree", `#${m.command_id}`, "Open the decree it gave")}
										{:else if m.task_id !== null}
											{@render handledBy(`/tasks/${m.task_id}`, "task", m.task_id, "Open the task whose command it was")}
										{:else}
											<StatusBadge kind="handled" status={m.handled_as} />
										{/if}
										<time class="text-xs text-muted-foreground tabular-nums" datetime={new Date(m.at).toISOString()} title={new Date(m.at).toLocaleString()}>{clock(m.at)}</time>
									</span>
								</div>
								<p class="line-clamp-3 text-sm whitespace-pre-wrap wrap-anywhere text-foreground/90">{m.text}</p>
							</div>
						</li>
					{/each}
				</ol>
			</section>
		{:else}
			<p class="py-16 text-center text-sm text-muted-foreground">{filtered ? "No messages match." : "Nobody has written to Herald yet."}</p>
		{/each}
		<div class="grid"><LoadMore query={inbox} /></div>
	</div>
{/if}
