<script lang="ts">
	import Check from "@lucide/svelte/icons/check";
	import ChevronsUpDown from "@lucide/svelte/icons/chevrons-up-down";
	import Eye from "@lucide/svelte/icons/eye";
	import EyeOff from "@lucide/svelte/icons/eye-off";
	import LogOut from "@lucide/svelte/icons/log-out";
	import Settings from "@lucide/svelte/icons/settings";
	import { createQuery, useQueryClient } from "@tanstack/svelte-query";
	import { setMode, userPrefersMode } from "mode-watcher";
	import { version } from "$app/env";
	import StatusBadge from "#lib/components/status-badge.svelte";
	import * as DropdownMenu from "#lib/components/ui/dropdown-menu/index.js";
	import * as Sidebar from "#lib/components/ui/sidebar/index.js";
	import UserAvatar from "#lib/components/user-avatar.svelte";
	import { COURTIER_PANEL, isMonarch } from "#lib/people.ts";
	import { queries } from "#lib/queries.ts";
	import { logout, session } from "#lib/session.ts";
	import { stopViewing, viewAs } from "#lib/switch.ts";
	import { THEMES, type Theme } from "#lib/themes.ts";

	/**
	 * Who's signed in, as the sidebar's last row: opens their settings, the theme, viewing the panel as a courtier (the
	 * monarch's) and signing out.
	 */
	let { onsettings, up }: { up: boolean; onsettings: () => void } = $props();
	const client = useQueryClient();
	const sidebar = Sidebar.useSidebar();

	const user = $derived(session.viewer ?? { name: "Signed in", avatar: null, role: null });
	let open = $state(false);
	/** The court to view the panel as, loaded once the menu is first opened. */
	const users = createQuery(() => ({ ...queries.users(), enabled: up && open && isMonarch(session.viewer) }));
	const courtiers = $derived((users.data ?? []).filter((u) => u.role === "courtier").toSorted((a, b) => (a.name ?? a.id).localeCompare(b.name ?? b.id)));
	/** Under their name: their role, and for a courtier what it lets them change; whom they're viewing the panel as, if anyone. */
	const ROLE_LINES = { monarch: "Monarch", courtier: "Courtier · your own tasks" } as const;
	const roleLine = $derived(session.viewingAs ? `Viewing as ${session.user?.name}` : user.role ? ROLE_LINES[user.role] : "");
</script>

<Sidebar.Menu>
	<Sidebar.MenuItem>
		<DropdownMenu.Root bind:open>
			<DropdownMenu.Trigger>
				{#snippet child({ props })}
					<Sidebar.MenuButton class="h-10 data-[state=open]:bg-sidebar-accent group-data-[collapsible=icon]:p-1!" {...props}>
						<UserAvatar {user} class="size-6" />
						<span class="grid min-w-0 flex-1 text-left leading-tight">
							<span class="truncate font-medium">{user.name}</span>
							<span class="truncate text-[11px] text-faint" title={user.role === "courtier" ? COURTIER_PANEL : undefined}>{roleLine}</span>
						</span>
						<ChevronsUpDown class="ml-auto size-3.5! text-faint" />
					</Sidebar.MenuButton>
				{/snippet}
			</DropdownMenu.Trigger>
			<DropdownMenu.Content class="w-(--bits-dropdown-menu-anchor-width) min-w-60" side={sidebar.isMobile ? "bottom" : "right"} align="end" sideOffset={6}>
				<DropdownMenu.Label class="flex items-center gap-2 font-normal">
					<UserAvatar {user} />
					<span class="grid min-w-0 flex-1 gap-1 leading-tight">
						<span class="truncate font-medium text-foreground">{user.name}</span>
						{#if user.role}<StatusBadge kind="role" status={user.role} />{/if}
					</span>
				</DropdownMenu.Label>
				<DropdownMenu.Separator />
				<DropdownMenu.Item onSelect={onsettings}><Settings /> Account & bot settings</DropdownMenu.Item>
				{#if up && isMonarch(session.viewer)}
					<DropdownMenu.Sub>
						<DropdownMenu.SubTrigger><Eye /> View as</DropdownMenu.SubTrigger>
						<DropdownMenu.SubContent class="max-h-80 min-w-52 overflow-y-auto">
							<DropdownMenu.Label class="text-xs font-normal text-muted-foreground">See the panel as a courtier does, read only</DropdownMenu.Label>
							{#each courtiers as courtier (courtier.id)}
								<DropdownMenu.Item onSelect={() => viewAs(courtier.id)}>
									<UserAvatar user={{ name: courtier.name ?? "?", avatar: courtier.avatar }} class="size-5 text-[9px]" />
									<span class="truncate">{courtier.name ?? courtier.id}</span>
									{#if courtier.id === session.user?.id && session.viewingAs}<Check class="ml-auto" aria-label="Viewing" />{/if}
								</DropdownMenu.Item>
							{:else}
								<p class="px-2 py-1.5 text-sm text-muted-foreground">{users.isPending ? "Loading…" : "No courtiers in this server's court."}</p>
							{/each}
						</DropdownMenu.SubContent>
					</DropdownMenu.Sub>
					{#if session.viewingAs}
						<DropdownMenu.Item onSelect={() => stopViewing()}><EyeOff /> Stop viewing as {session.user?.name}</DropdownMenu.Item>
					{/if}
				{/if}
				<DropdownMenu.Separator />
				<DropdownMenu.Label class="text-xs font-normal text-muted-foreground">Theme</DropdownMenu.Label>
				<DropdownMenu.RadioGroup value={userPrefersMode.current} onValueChange={(mode) => setMode(mode as Theme)}>
					{#each THEMES as theme (theme.value)}
						<DropdownMenu.RadioItem value={theme.value} closeOnSelect={false}><theme.icon /> {theme.label}</DropdownMenu.RadioItem>
					{/each}
				</DropdownMenu.RadioGroup>
				<DropdownMenu.Separator />
				<DropdownMenu.Item variant="destructive" onSelect={() => logout(client)}><LogOut /> Sign out</DropdownMenu.Item>
				<p class="px-2 pt-1 pb-0.5 font-mono text-[10px] text-faint">build {version}</p>
			</DropdownMenu.Content>
		</DropdownMenu.Root>
	</Sidebar.MenuItem>
</Sidebar.Menu>
