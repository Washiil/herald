<script lang="ts">
	import Boxes from "@lucide/svelte/icons/boxes";
	import Check from "@lucide/svelte/icons/check";
	import ChevronsUpDown from "@lucide/svelte/icons/chevrons-up-down";
	import { createQuery } from "@tanstack/svelte-query";
	import type { FleetServer } from "$api";
	import { goto } from "$app/navigation";
	import { page } from "$app/state";
	import { lookOf, WORKER_HINT } from "#lib/badges.ts";
	import ServerMark from "#lib/components/server-mark.svelte";
	import * as DropdownMenu from "#lib/components/ui/dropdown-menu/index.js";
	import * as Sidebar from "#lib/components/ui/sidebar/index.js";
	import { plural } from "#lib/format.ts";
	import { guildId } from "#lib/guild.ts";
	import { isMonarch } from "#lib/people.ts";
	import { queries } from "#lib/queries.ts";
	import { session } from "#lib/session.ts";
	import { openServer, stopViewing } from "#lib/switch.ts";

	/**
	 * The server the panel is open on, as the sidebar's second row (under Herald's own): opens the list of servers to switch
	 * to, and for the monarch the Guilds page. Built as the account row at the bottom is.
	 */
	const sidebar = Sidebar.useSidebar();
	const fleet = createQuery(() => queries.fleet());
	const servers = $derived(fleet.data ?? page.data.servers ?? []);
	const current = $derived(servers.find((s) => s.id === guildId) ?? page.data.guild ?? null);
	/** Whoever is signed in rules: the Guilds page is theirs, even while they view the panel as a courtier. */
	const monarch = $derived(isMonarch(session.viewer));

	/** Under a server's name: how many are in it while its worker runs, else what its worker is doing. */
	function lineOf(server: FleetServer): string {
		if (server.status !== "running") return lookOf({ kind: "worker", status: server.status }).label;
		return server.members === null ? "Discord server" : plural(server.members, "member");
	}

	function manage() {
		if (session.viewingAs) stopViewing("/guilds", "");
		else void goto("/guilds");
	}
</script>

<Sidebar.Menu>
	<Sidebar.MenuItem>
		<DropdownMenu.Root>
			<DropdownMenu.Trigger>
				{#snippet child({ props })}
					<Sidebar.MenuButton class="h-10 data-[state=open]:bg-sidebar-accent group-data-[collapsible=icon]:p-1!" tooltipContent={current?.name ?? "Servers"} {...props}>
						<ServerMark icon={current?.icon} class="size-6" status={current && current.status !== "running" ? current.status : undefined} />
						<span class="grid min-w-0 flex-1 text-left leading-tight">
							<span class="truncate font-medium">{current?.name ?? "No server"}</span>
							<span class="truncate text-[11px] text-faint">{current ? lineOf(current) : "Choose one"}</span>
						</span>
						<ChevronsUpDown class="ml-auto size-3.5! text-faint" />
					</Sidebar.MenuButton>
				{/snippet}
			</DropdownMenu.Trigger>
			<DropdownMenu.Content class="w-(--bits-dropdown-menu-anchor-width) min-w-60 [--mark-ring:var(--popover)]" side={sidebar.isMobile ? "bottom" : "right"} align="start" sideOffset={6}>
				<DropdownMenu.Label class="text-xs font-normal text-muted-foreground">Servers</DropdownMenu.Label>
				{#each servers as server (server.id)}
					<DropdownMenu.Item onSelect={() => openServer(server.id)} title={server.status === "running" ? undefined : WORKER_HINT[server.status]}>
						<ServerMark icon={server.icon} class="size-6" status={server.status} />
						<span class="grid min-w-0 flex-1 leading-tight">
							<span class="truncate">{server.name}</span>
							<span class="truncate text-[11px] text-faint">{lineOf(server)}</span>
						</span>
						{#if server.id === guildId}<Check class="ml-auto" aria-label="Open" />{/if}
					</DropdownMenu.Item>
				{/each}
				{#if monarch}
					<DropdownMenu.Separator />
					<DropdownMenu.Item onSelect={manage}><Boxes /> Manage guilds</DropdownMenu.Item>
				{/if}
			</DropdownMenu.Content>
		</DropdownMenu.Root>
	</Sidebar.MenuItem>
</Sidebar.Menu>
