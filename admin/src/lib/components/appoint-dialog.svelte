<script lang="ts">
	import Search from "@lucide/svelte/icons/search";
	import { createQuery } from "@tanstack/svelte-query";
	import type { AppointRequest, CourtChange, MemberMatch } from "$api";
	import { action } from "#lib/actions.svelte.ts";
	import { api } from "#lib/api.ts";
	import StatusBadge from "#lib/components/status-badge.svelte";
	import { Button } from "#lib/components/ui/button/index.js";
	import * as Dialog from "#lib/components/ui/dialog/index.js";
	import { Input } from "#lib/components/ui/input/index.js";
	import { Label } from "#lib/components/ui/label/index.js";
	import UserAvatar from "#lib/components/user-avatar.svelte";
	import { queries } from "#lib/queries.ts";

	/** Finds someone by name, mention or id and appoints them to the court under a name of the monarch's choosing. */
	let { open = $bindable(false) }: { open?: boolean } = $props();

	let typed = $state("");
	/** What was typed, once typing pauses, so each key doesn't search. */
	let query = $state("");
	let chosen = $state<MemberMatch | null>(null);
	let name = $state("");
	$effect(() => {
		const text = typed.trim();
		const timer = setTimeout(() => (query = text), 250);
		return () => clearTimeout(timer);
	});
	const matches = createQuery(() => queries.members(query));

	/** Why someone can't be appointed, if they can't. */
	const why = (m: MemberMatch) => (m.bot ? "a bot" : m.role === "monarch" ? "the monarch" : m.role === "courtier" ? "already in the court" : null);

	const appoint = action({
		run: (m: MemberMatch) => api.send<CourtChange>("POST", `/api/users/${m.id}/court`, { name: name.trim() } satisfies AppointRequest),
		affects: ["users", "members", "overview"],
		done: () => `${name.trim()} is now in the court.`,
	});

	function choose(m: MemberMatch) {
		chosen = m;
		name = m.name;
	}

	function submit(event: SubmitEvent) {
		event.preventDefault();
		if (chosen) appoint.mutate(chosen, { onSuccess: () => (open = false) });
	}

	/** A fresh search each time it opens: cleared once it has closed (however it was closed), so nothing blanks as it fades. */
	function reset(isOpen: boolean) {
		if (isOpen) return;
		typed = query = name = "";
		chosen = null;
	}
</script>

<Dialog.Root bind:open onOpenChangeComplete={reset}>
	<Dialog.Content class="sm:max-w-md">
		<form class="grid gap-4" onsubmit={submit}>
			<Dialog.Header>
				<Dialog.Title>Appoint a courtier</Dialog.Title>
				<Dialog.Description>Courtiers can give mild decrees, and use any powers you grant them in Settings › Court; Herald enforces both.</Dialog.Description>
			</Dialog.Header>
			<div class="relative">
				<Search class="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
				<Input class="pl-8" placeholder="Name, @mention or user id" aria-label="Find someone" bind:value={typed} autofocus />
			</div>
			<div class="grid max-h-64 min-h-24 content-start gap-1 overflow-y-auto" role="listbox" aria-label="People found">
				{#if !query}
					<p class="py-6 text-center text-sm text-muted-foreground">Search the server, and everyone who has written to Herald.</p>
				{:else if matches.isPending}
					<p class="py-6 text-center text-sm text-muted-foreground">Looking…</p>
				{:else if matches.isError}
					<p class="py-6 text-center text-sm text-destructive">{matches.error.message}</p>
				{:else}
					{#each matches.data ?? [] as m (m.id)}
						{@const blocked = why(m)}
						<button
							type="button"
							role="option"
							aria-selected={chosen?.id === m.id}
							disabled={!!blocked}
							onclick={() => choose(m)}
							class={[
								"flex items-center gap-3 rounded-md px-2 py-1.5 text-left text-sm disabled:opacity-60",
								chosen?.id === m.id ? "bg-accent ring-1 ring-ring" : "enabled:hover:bg-accent",
							]}
						>
							<UserAvatar user={m} />
							<span class="grid min-w-0 flex-1 leading-tight">
								<span class="truncate font-medium">{m.name}</span>
								<span class="truncate text-xs text-muted-foreground">{m.username ? `@${m.username}` : "has written to Herald"} · <span class="font-mono">{m.id}</span></span>
							</span>
							{#if blocked}<span class="text-xs text-muted-foreground">{blocked}</span>{:else}<StatusBadge kind="role" status={m.role} />{/if}
						</button>
					{:else}
						<p class="py-6 text-center text-sm text-muted-foreground">Nobody matches “{query}”.</p>
					{/each}
				{/if}
			</div>
			{#if chosen}
				<div class="grid gap-2">
					<Label for="appoint-name">Court name</Label>
					<Input id="appoint-name" required maxlength={100} bind:value={name} />
				</div>
			{/if}
			<Dialog.Footer>
				<Button type="button" variant="outline" onclick={() => (open = false)}>Cancel</Button>
				<Button type="submit" disabled={!chosen || !name.trim() || appoint.isPending}>Appoint</Button>
			</Dialog.Footer>
		</form>
	</Dialog.Content>
</Dialog.Root>
