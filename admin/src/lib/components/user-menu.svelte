<script lang="ts">
	import ChevronsUpDown from "@lucide/svelte/icons/chevrons-up-down";
	import LogOut from "@lucide/svelte/icons/log-out";
	import Settings from "@lucide/svelte/icons/settings";
	import { useQueryClient } from "@tanstack/svelte-query";
	import { setMode, userPrefersMode } from "mode-watcher";
	import { version } from "$app/env";
	import { goto } from "$app/navigation";
	import StatusBadge from "#lib/components/status-badge.svelte";
	import * as DropdownMenu from "#lib/components/ui/dropdown-menu/index.js";
	import * as Sidebar from "#lib/components/ui/sidebar/index.js";
	import UserAvatar from "#lib/components/user-avatar.svelte";
	import { COURTIER_POWERS } from "#lib/people.ts";
	import { logout, session } from "#lib/session.ts";
	import { THEMES, type Theme } from "#lib/themes.ts";

	/** Who's signed in, as the sidebar's last row: opens their settings, the theme and signing out. */
	const client = useQueryClient();
	const sidebar = Sidebar.useSidebar();

	const user = $derived(session.user ?? { name: "Signed in", avatar: null, role: null });
	/** Under their name: their role, and for a courtier what it lets them change. */
	const ROLE_LINES = { monarch: "Monarch", courtier: "Courtier · your own tasks" } as const;
	const roleLine = $derived(user.role ? ROLE_LINES[user.role] : "");
</script>

<Sidebar.Menu>
	<Sidebar.MenuItem>
		<DropdownMenu.Root>
			<DropdownMenu.Trigger>
				{#snippet child({ props })}
					<Sidebar.MenuButton class="h-10 data-[state=open]:bg-sidebar-accent group-data-[collapsible=icon]:p-1!" {...props}>
						<UserAvatar {user} class="size-6" />
						<span class="grid min-w-0 flex-1 text-left leading-tight">
							<span class="truncate font-medium">{user.name}</span>
							<span class="truncate text-[11px] text-faint" title={user.role === "courtier" ? COURTIER_POWERS : undefined}>{roleLine}</span>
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
				<DropdownMenu.Item onSelect={() => goto("/settings")}><Settings /> Settings</DropdownMenu.Item>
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
