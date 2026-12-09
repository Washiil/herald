<script lang="ts">
	import ChevronDown from "@lucide/svelte/icons/chevron-down";
	import Play from "@lucide/svelte/icons/play";
	import Server from "@lucide/svelte/icons/server";
	import PenLine from "@lucide/svelte/icons/pen-line";
	import Upload from "@lucide/svelte/icons/upload";
	import type { Component } from "svelte";
	import { createQuery } from "@tanstack/svelte-query";
	import { Button } from "#lib/components/ui/button/index.js";
	import * as DropdownMenu from "#lib/components/ui/dropdown-menu/index.js";
	import { queries } from "#lib/queries.ts";
	import type { DeployAction } from "#lib/studio/deploy.ts";

	/**
	 * The title bar's Start, Start again, Update or Rename (see deployButton; `why` says why it can't), and before a start, the
	 * server to start it in when Herald is in more than one (`guildId`, null for the home one).
	 */
	let {
		action,
		why,
		deploying,
		guildId,
		onguild,
		onclick,
	}: {
		action: DeployAction;
		why: string | null;
		deploying: boolean;
		guildId: string | null;
		onguild: (id: string) => void;
		onclick: () => void;
	} = $props();
	const starts = $derived(action === "start" || action === "again");
	const guilds = createQuery(() => ({ ...queries.guilds(), enabled: starts }));
	const chosen = $derived(guilds.data?.find((g) => (guildId === null ? g.home : g.id === guildId)));
	/** How each action reads. */
	const LOOKS: Record<DeployAction, { label: string; busy: string; icon: Component; title: string }> = {
		start: { label: "Start task", busy: "Starting…", icon: Play, title: "Save the code as a task and run its setup now" },
		again: { label: "Start again", busy: "Starting…", icon: Play, title: "Its task has ended: start a new one from this code" },
		update: { label: "Update task", busy: "Updating…", icon: Upload, title: "Swap the task's code for this one now (if its new setup fails, it keeps the old one)" },
		rename: { label: "Rename task", busy: "Renaming…", icon: PenLine, title: "Only the name changed: the task's description changes, and its code runs on as it is" },
	};
	const look = $derived(LOOKS[action]);
</script>

{#if starts && guilds.data && guilds.data.length > 1}
	<DropdownMenu.Root>
		<DropdownMenu.Trigger>
			{#snippet child({ props })}
				<Button {...props} variant="ghost" size="sm" class="max-w-40 shrink-0 gap-1 px-2 text-xs text-muted-foreground" title="The server the task will run in">
					<Server class="size-3.5" /><span class="truncate">{chosen?.name ?? "Server"}</span><ChevronDown class="size-3 opacity-60" />
				</Button>
			{/snippet}
		</DropdownMenu.Trigger>
		<DropdownMenu.Content align="end" class="w-56">
			<DropdownMenu.Label class="text-xs font-normal text-muted-foreground">Start it in</DropdownMenu.Label>
			<DropdownMenu.RadioGroup value={chosen?.id ?? ""} onValueChange={(id) => id && onguild(id)}>
				{#each guilds.data as guild (guild.id)}
					<DropdownMenu.RadioItem value={guild.id}>{guild.name}{#if guild.home}<span class="ml-auto text-xs text-muted-foreground">home</span>{/if}</DropdownMenu.RadioItem>
				{/each}
			</DropdownMenu.RadioGroup>
		</DropdownMenu.Content>
	</DropdownMenu.Root>
{/if}
<span title={why ?? look.title}>
	<Button size="sm" class="shrink-0" disabled={why !== null} {onclick}><look.icon />{deploying ? look.busy : look.label}</Button>
</span>
