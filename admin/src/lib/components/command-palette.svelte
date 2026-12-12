<script lang="ts">
	import CodeXml from "@lucide/svelte/icons/code-xml";
	import LogOut from "@lucide/svelte/icons/log-out";
	import Moon from "@lucide/svelte/icons/moon";
	import Settings from "@lucide/svelte/icons/settings";
	import Sun from "@lucide/svelte/icons/sun";
	import ListChecks from "@lucide/svelte/icons/list-checks";
	import { createQuery, useQueryClient } from "@tanstack/svelte-query";
	import { mode, toggleMode } from "mode-watcher";
	import { goto } from "$app/navigation";
	import { BADGES, lookOf } from "#lib/badges.ts";
	import ServerMark from "#lib/components/server-mark.svelte";
	import * as Command from "#lib/components/ui/command/index.js";
	import UserAvatar from "#lib/components/user-avatar.svelte";
	import { guildId } from "#lib/guild.ts";
	import { pageGroups } from "#lib/nav.ts";
	import { queries } from "#lib/queries.ts";
	import { logout, session } from "#lib/session.ts";
	import { PROFILE_SECTIONS, type ProfileTab, SECTIONS } from "#lib/settings.ts";
	import { openServer } from "#lib/switch.ts";

	/**
	 * ⌘K (or the sidebar's search button): every page by section, Settings' sections, people, active tasks, the other
	 * servers to switch to, and a few actions (making a task).
	 */
	let { open = $bindable(false), up, onsettings }: { open?: boolean; up: boolean; onsettings: (tab: ProfileTab) => void } = $props();
	const client = useQueryClient();
	// Loaded once the palette is first opened, not on every page.
	const users = createQuery(() => ({ ...queries.users(), enabled: open && up }));
	const tasks = createQuery(() => ({ ...queries.tasks(), enabled: open && up }));
	const active = $derived(tasks.data?.filter((t) => t.status === "active") ?? []);
	const fleet = createQuery(() => queries.fleet());
	const others = $derived(fleet.data?.filter((s) => s.id !== guildId) ?? []);

	function onkeydown(event: KeyboardEvent) {
		if (event.key !== "k" || !(event.metaKey || event.ctrlKey)) return;
		event.preventDefault();
		open = !open;
	}

	let search = $state("");
	$effect(() => {
		if (!open) search = "";
	});
	const searching = $derived(search.trim() !== "");
	/** Words of an item that start with what's typed rank first, then anywhere inside it; loose letter matching is out, so pages don't crowd out people. */
	function match(value: string, typed: string): number {
		const q = typed.trim().toLowerCase();
		if (!q) return 1;
		const text = value.toLowerCase();
		if (text.split(/\s+/).some((word) => word.startsWith(q))) return 1;
		return text.includes(q) ? 0.5 : 0;
	}

	/** Closes the palette, then does `then`. */
	const run = (then: () => unknown) => () => {
		open = false;
		then();
	};
</script>

<svelte:document {onkeydown} />

{#snippet pagesList()}
		{#each pageGroups(session.isMonarch) as { group, pages } (group)}
			<Command.Group heading={group}>
				{#each pages as item (item.href)}
					<Command.Item value={`${item.title} ${item.description}`} onSelect={run(() => goto(item.href))}>
						<item.icon />
						<span>{item.title}</span>
					</Command.Item>
				{/each}
			</Command.Group>
		{/each}
{/snippet}

{#snippet entities()}
		{#if up && users.data?.length}
			<Command.Group heading="Users">
				{#each users.data as user (user.id)}
					<Command.Item value={`person ${user.name ?? ""} ${user.id}`} onSelect={run(() => goto(`/users/${user.id}`))}>
						<UserAvatar user={{ name: user.name ?? "?", avatar: user.avatar }} class="size-5 text-[9px]" />
						<span>{user.name ?? user.id}</span>
						<span class="ml-auto text-xs text-muted-foreground">{BADGES.role[user.role].label}</span>
					</Command.Item>
				{/each}
			</Command.Group>
		{/if}
		{#if up && active.length}
			<Command.Group heading="Active tasks">
				{#each active as task (task.id)}
					<Command.Item value={`task ${task.id} ${task.description}`} onSelect={run(() => goto(`/tasks/${task.id}`))}>
						<ListChecks />
						<span class="truncate">{task.description}</span>
						<span class="ml-auto font-mono text-xs text-muted-foreground">{task.id}</span>
					</Command.Item>
				{/each}
			</Command.Group>
		{/if}
{/snippet}

<Command.Dialog bind:open class="top-[min(12svh,7rem)] p-2 sm:max-w-2xl sm:p-3" title="Go to" description="Jump to a page, a person or a task" filter={match}>
	<Command.Input placeholder="Go to a page, a person or a task, or do something…" bind:value={search} />
	<Command.List class="max-h-[min(28rem,60svh,calc(80svh-6rem))]">
		<Command.Empty>Nothing matches.</Command.Empty>
		<!-- While searching, people and tasks come first: a name is what's usually looked for. -->
		{#if searching}{@render entities()}{/if}
		{@render pagesList()}
		{#if !searching}{@render entities()}{/if}
		<Command.Group heading="Server settings">
			{#each SECTIONS as section (section.id)}
				<Command.Item value={`settings ${section.title} ${section.description}`} onSelect={run(() => goto(`/settings#${section.id}`))}>
					<Settings />
					<span>{section.title}</span>
				</Command.Item>
			{/each}
		</Command.Group>
		<Command.Group heading="Account & bot settings">
			{#each PROFILE_SECTIONS as section (section.id)}
				<Command.Item value={`profile bot settings ${section.title} ${section.description}`} onSelect={run(() => onsettings(section.id))}>
					<Settings />
					<span>{section.title}</span>
				</Command.Item>
			{/each}
		</Command.Group>
		{#if others.length}
			<Command.Group heading="Switch server">
				{#each others as server (server.id)}
					<Command.Item value={`server ${server.name} ${server.id}`} onSelect={run(() => openServer(server.id))}>
						<ServerMark {server} class="size-5 [--mark-ring:var(--popover)]" status={server.status} />
						<span class="truncate">{server.name}</span>
						{#if server.status !== "running"}<span class="ml-auto text-xs text-muted-foreground">{lookOf({ kind: "worker", status: server.status }).label}</span>{/if}
					</Command.Item>
				{/each}
			</Command.Group>
		{/if}
		<Command.Separator />
		<Command.Group heading="Actions">
			<Command.Item value="new task studio" onSelect={run(() => goto("/studio"))}><CodeXml /><span>New task</span></Command.Item>
			<Command.Item value="toggle theme dark light" onSelect={run(toggleMode)}>
				{#if mode.current === "dark"}<Sun />{:else}<Moon />{/if}
				<span>Switch to {mode.current === "dark" ? "light" : "dark"} mode</span>
			</Command.Item>
			<Command.Item value="log out sign out" onSelect={run(() => logout(client))}>
				<LogOut />
				<span>Sign out</span>
			</Command.Item>
		</Command.Group>
	</Command.List>
</Command.Dialog>
