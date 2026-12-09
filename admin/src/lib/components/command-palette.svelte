<script lang="ts">
	import LogOut from "@lucide/svelte/icons/log-out";
	import Moon from "@lucide/svelte/icons/moon";
	import Sun from "@lucide/svelte/icons/sun";
	import { useQueryClient } from "@tanstack/svelte-query";
	import { mode, toggleMode } from "mode-watcher";
	import { goto } from "$app/navigation";
	import * as Command from "#lib/components/ui/command/index.js";
	import { groupsFor } from "#lib/nav.ts";
	import { logout, session } from "#lib/session.ts";

	/** ⌘K (or the top bar's search button): every page, by section, and a few actions. */
	let { open = $bindable(false) }: { open?: boolean } = $props();
	const client = useQueryClient();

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
	<Command.Input placeholder="Go to a page, or do something…" />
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
