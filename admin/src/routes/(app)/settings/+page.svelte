<script lang="ts">
	import Cpu from "@lucide/svelte/icons/cpu";
	import Crown from "@lucide/svelte/icons/crown";
	import Hash from "@lucide/svelte/icons/hash";
	import Lock from "@lucide/svelte/icons/lock";
	import MonitorCog from "@lucide/svelte/icons/monitor-cog";
	import ShieldBan from "@lucide/svelte/icons/shield-ban";
	import UserPlus from "@lucide/svelte/icons/user-plus";
	import Users from "@lucide/svelte/icons/users";
	import { createQuery } from "@tanstack/svelte-query";
	import { version } from "$app/env";
	import type { BlockChange, BlockedChannelsResponse, BlockRequest } from "$api";
	import { action } from "#lib/actions.svelte.ts";
	import { api } from "#lib/api.ts";
	import AppointDialog from "#lib/components/appoint-dialog.svelte";
	import ConfirmDialog from "#lib/components/confirm-dialog.svelte";
	import CourtActions from "#lib/components/court-actions.svelte";
	import ModelPicker from "#lib/components/model-picker.svelte";
	import MonarchOnly from "#lib/components/monarch-only.svelte";
	import PageHeader from "#lib/components/page-header.svelte";
	import RelativeTime from "#lib/components/relative-time.svelte";
	import StatusBadge from "#lib/components/status-badge.svelte";
	import { Button } from "#lib/components/ui/button/index.js";
	import * as Card from "#lib/components/ui/card/index.js";
	import { Input } from "#lib/components/ui/input/index.js";
	import { Skeleton } from "#lib/components/ui/skeleton/index.js";
	import UserCell from "#lib/components/user-cell.svelte";
	import { count, usd } from "#lib/format.ts";
	import { queries } from "#lib/queries.ts";
	import { session } from "#lib/session.ts";

	type Blocked = BlockedChannelsResponse[number];

	/** The page's sections, for its side navigation. */
	const SECTIONS = [
		{ id: "model", title: "Model", icon: Cpu },
		{ id: "court", title: "Court", icon: Users },
		{ id: "channels", title: "Blocked channels", icon: ShieldBan },
		{ id: "panel", title: "This panel", icon: MonitorCog },
	];

	const users = createQuery(() => queries.users());
	/** The monarch first, then courtiers by when they joined. */
	const court = $derived(
		(users.data ?? []).filter((u) => u.role !== "stranger").toSorted((a, b) => (a.role === "monarch" ? -1 : b.role === "monarch" ? 1 : (a.courtSince ?? 0) - (b.courtSince ?? 0))),
	);
	let appointing = $state(false);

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

{#snippet heading(id: string, title: string, description: string)}
	<div class="grid gap-1">
		<h2 id={`${id}-title`} class="text-lg font-semibold tracking-tight">{title}</h2>
		<p class="text-sm text-muted-foreground">{description}</p>
	</div>
{/snippet}

<PageHeader />

<div class="grid gap-8 lg:grid-cols-[12rem_minmax(0,1fr)]">
	<nav aria-label="Settings sections" class="hidden lg:block">
		<ul class="sticky top-20 grid gap-0.5 text-sm">
			{#each SECTIONS as section (section.id)}
				<li>
					<a href={`#${section.id}`} class="flex items-center gap-2 rounded-md px-2 py-1.5 text-muted-foreground hover:bg-accent hover:text-foreground">
						<section.icon class="size-4" />
						{section.title}
					</a>
				</li>
			{/each}
		</ul>
	</nav>

	<div class="grid max-w-3xl gap-10">
		<section id="model" class="grid scroll-mt-20 gap-4" aria-labelledby="model-title">
			{@render heading("model", "Model", "The Claude model that plans decrees, and the one ctx.ai and the panel's AI use. Switching takes effect at once.")}
			<Card.Root><Card.Content><ModelPicker /></Card.Content></Card.Root>
		</section>

		<section id="court" class="grid scroll-mt-20 gap-4" aria-labelledby="court-title">
			<div class="flex flex-wrap items-end justify-between gap-3">
				{@render heading("court", "Court", "Who may command Herald besides you. Removing a courtier cancels their tasks.")}
				<MonarchOnly><Button onclick={() => (appointing = true)}><UserPlus /> Add courtier</Button></MonarchOnly>
			</div>
			<Card.Root class="py-0">
				{#if users.isError}
					<p class="p-4 text-sm text-destructive" role="alert">Couldn't load the court: {users.error.message}</p>
				{:else if !users.data}
					<div class="p-4"><Skeleton class="h-24 w-full" /></div>
				{:else}
					<ul class="divide-y" aria-label="The court">
						{#each court as user (user.id)}
							<li class="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
								<div class="grid min-w-0 flex-1 gap-0.5">
									<span class="flex min-w-0 items-center gap-2">
										<UserCell id={user.id} name={user.name} avatar={user.avatar} size="md" />
										<StatusBadge kind="role" status={user.role} />
									</span>
									<span class="pl-10 text-xs text-muted-foreground">
										{#if user.role === "monarch"}
											Rules the court; can't be removed
										{:else}
											Joined <RelativeTime at={user.courtSince} />
										{/if}
										· {count(user.decrees)} decree{user.decrees === 1 ? "" : "s"} · {usd(user.spend)} · {count(user.activeTasks)} active task{user.activeTasks === 1 ? "" : "s"}
									</span>
								</div>
								<div class="flex items-center gap-1">
									{#if user.role === "monarch"}
										<Lock class="size-4 text-muted-foreground" aria-label="The monarch can't be removed" />
									{:else}
										<CourtActions {user} compact />
									{/if}
								</div>
							</li>
						{/each}
						{#if court.length < 2}
							<li class="flex flex-col items-center gap-2 px-4 py-8 text-center text-sm text-muted-foreground">
								<Crown class="size-6 text-muted-foreground" />
								No courtiers yet: only you command Herald.
							</li>
						{/if}
					</ul>
				{/if}
			</Card.Root>
		</section>

		<section id="channels" class="grid scroll-mt-20 gap-4" aria-labelledby="channels-title">
			{@render heading("channels", "Blocked channels", "Herald stays out of these: it ignores commands there, and no task or call may read or act in them. Blocking a category covers its channels.")}
			<Card.Root class="gap-0 py-0">
				<MonarchOnly>
					<form class="flex gap-2 border-b p-4" onsubmit={submit}>
						<Input placeholder="#general, a <#mention> or a channel id" aria-label="Channel to block" bind:value={channel} />
						<Button type="submit" variant="outline" disabled={block.isPending || !channel.trim()}>Block</Button>
					</form>
				</MonarchOnly>
				{#if blocked.isError}
					<p class="p-4 text-sm text-destructive" role="alert">Couldn't load the blocked channels: {blocked.error.message}</p>
				{:else if !blocked.data}
					<div class="p-4"><Skeleton class="h-16 w-full" /></div>
				{:else}
					<ul class="divide-y" aria-label="Blocked channels">
						{#each blocked.data as row (row.channel_id)}
							<li class="flex items-center gap-3 px-4 py-3">
								<span class="flex size-8 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground"><Hash class="size-4" /></span>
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
							</li>
						{:else}
							<li class="px-4 py-8 text-center text-sm text-muted-foreground">No channels are blocked: Herald may act anywhere it can see.</li>
						{/each}
					</ul>
				{/if}
			</Card.Root>
		</section>

		<section id="panel" class="grid scroll-mt-20 gap-4" aria-labelledby="panel-title">
			{@render heading("panel", "This panel", "Who's signed in, and which build of the panel this is.")}
			<Card.Root>
				<Card.Content class="grid gap-3 text-sm sm:grid-cols-2">
					<div class="grid gap-1">
						<span class="text-xs text-muted-foreground">Signed in as</span>
						{#if session.user}
							<span class="flex items-center gap-2"><UserCell id={session.user.id} name={session.user.name} avatar={session.user.avatar} /><StatusBadge kind="role" status={session.user.role} /></span>
						{:else}
							<span>Unknown</span>
						{/if}
					</div>
					<div class="grid gap-1">
						<span class="text-xs text-muted-foreground">Build</span>
						<span class="font-mono">{version}</span>
					</div>
				</Card.Content>
			</Card.Root>
		</section>
	</div>
</div>

<AppointDialog bind:open={appointing} />

<ConfirmDialog
	bind:open={confirming}
	title={`Unblock ${unblocking ? channelName({ name: unblocking.name, id: unblocking.channel_id }) : ""}?`}
	description="Herald may then read, post and act in it again, and so may tasks."
	confirm="Unblock"
	onconfirm={() => unblocking && unblock.mutate(unblocking.channel_id)}
/>
