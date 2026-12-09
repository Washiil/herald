<script lang="ts">
	import LogOut from "@lucide/svelte/icons/log-out";
	import Moon from "@lucide/svelte/icons/moon";
	import Sun from "@lucide/svelte/icons/sun";
	import ListChecks from "@lucide/svelte/icons/list-checks";
	import { createQuery, useQueryClient } from "@tanstack/svelte-query";
	import { mode, toggleMode } from "mode-watcher";
	import { goto } from "$app/navigation";
	import * as Command from "#lib/components/ui/command/index.js";
	import UserAvatar from "#lib/components/user-avatar.svelte";
	import { groupsFor } from "#lib/nav.ts";
	import { queries } from "#lib/queries.ts";
	import { logout, session } from "#lib/session.ts";

	/** ⌘K (or the top bar's search button): every page by section, people, active tasks, and a few actions. */
	let { open = $bindable(false) }: { open?: boolean } = $props();
	const client = useQueryClient();
	// Loaded once the palette is first opened, not on every page.
	const users = createQuery(() => ({ ...queries.users(), enabled: open }));
	const tasks = createQuery(() => ({ ...queries.tasks(), enabled: open }));
	const active = $derived(tasks.data?.filter((t) => t.status === "active") ?? []);

	function onkeydown(event: KeyboardEvent) {
		if (event.key !== "k" || !(event.metaKey || event.ctrlKey)) return;
		event.preventDefault();
		open = !open;
	}

	/** Closes the palette, then does `then`. */
	const run = (then: () => unknown) => () => {
		open = false;
		then();
	};
</script>

<svelte:document {onkeydown} />

<Command.Dialog bind:open title="Go to" description="Jump to a page of the panel">
	<Command.Input placeholder="Go to a page, a person or a task, or do something…" />
	<Command.List>
		<Command.Empty>Nothing matches.</Command.Empty>
		{#each groupsFor(session.isMonarch) as { group, pages } (group)}
			<Command.Group heading={group}>
				{#each pages as item (item.href)}
					<Command.Item value={`${item.title} ${item.description}`} onSelect={run(() => goto(item.href))}>
						<item.icon />
						<span>{item.title}</span>
					</Command.Item>
				{/each}
			</Command.Group>
		{/each}
		{#if users.data?.length}
			<Command.Group heading="Users">
				{#each users.data as user (user.id)}
					<Command.Item value={`person ${user.name ?? ""} ${user.id}`} onSelect={run(() => goto(`/users/${user.id}`))}>
						<UserAvatar user={{ name: user.name ?? "?", avatar: user.avatar }} class="size-5 text-[9px]" />
						<span>{user.name ?? user.id}</span>
						<span class="ml-auto text-xs text-muted-foreground">{user.role}</span>
					</Command.Item>
				{/each}
			</Command.Group>
		{/if}
		{#if active.length}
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
		<Command.Separator />
		<Command.Group heading="Actions">
			<Command.Item value="toggle theme dark light" onSelect={run(toggleMode)}>
				{#if mode.current === "dark"}<Sun />{:else}<Moon />{/if}
				<span>Switch to {mode.current === "dark" ? "light" : "dark"} mode</span>
			</Command.Item>
			<Command.Item value="log out sign out" onSelect={run(() => logout(client))}>
				<LogOut />
				<span>Log out</span>
			</Command.Item>
		</Command.Group>
	</Command.List>
</Command.Dialog>
