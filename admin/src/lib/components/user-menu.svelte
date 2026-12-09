<script lang="ts">
	import ChevronsUpDown from "@lucide/svelte/icons/chevrons-up-down";
	import LogOut from "@lucide/svelte/icons/log-out";
	import Monitor from "@lucide/svelte/icons/monitor";
	import Moon from "@lucide/svelte/icons/moon";
	import Settings from "@lucide/svelte/icons/settings";
	import Sun from "@lucide/svelte/icons/sun";
	import { useQueryClient } from "@tanstack/svelte-query";
	import { setMode, userPrefersMode } from "mode-watcher";
	import { version } from "$app/env";
	import { goto } from "$app/navigation";
	import StatusBadge from "#lib/components/status-badge.svelte";
	import * as DropdownMenu from "#lib/components/ui/dropdown-menu/index.js";
	import * as Sidebar from "#lib/components/ui/sidebar/index.js";
	import UserAvatar from "#lib/components/user-avatar.svelte";
	import { logout, session } from "#lib/session.ts";

	/** Who's signed in, as the sidebar's last row: opens their settings, the theme and logging out. */
	const client = useQueryClient();
	const sidebar = Sidebar.useSidebar();

	const THEMES = [
		{ value: "light", label: "Light", icon: Sun },
		{ value: "dark", label: "Dark", icon: Moon },
		{ value: "system", label: "System", icon: Monitor },
	] as const;
	type Theme = (typeof THEMES)[number]["value"];

	const user = $derived(session.user ?? { name: "Signed in", avatar: null, role: null });
</script>

<Sidebar.Menu>
	<Sidebar.MenuItem>
		<DropdownMenu.Root>
			<DropdownMenu.Trigger>
				{#snippet child({ props })}
					<Sidebar.MenuButton size="lg" class="data-[state=open]:bg-sidebar-accent group-data-[collapsible=icon]:p-0!" {...props}>
						<UserAvatar {user} class="rounded-lg" />
						<span class="grid min-w-0 flex-1 text-left leading-tight">
							<span class="truncate font-medium">{user.name}</span>
							<span class="truncate text-xs text-muted-foreground capitalize">{user.role ?? "Read-only"}</span>
						</span>
						<ChevronsUpDown class="ml-auto size-4 text-muted-foreground" />
					</Sidebar.MenuButton>
				{/snippet}
			</DropdownMenu.Trigger>
			<DropdownMenu.Content class="w-(--bits-dropdown-menu-anchor-width) min-w-60" side={sidebar.isMobile ? "bottom" : "right"} align="end" sideOffset={6}>
				<DropdownMenu.Label class="flex items-center gap-2 font-normal">
					<UserAvatar {user} class="rounded-lg" />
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
				<DropdownMenu.Item variant="destructive" onSelect={() => logout(client)}><LogOut /> Log out</DropdownMenu.Item>
				<p class="px-2 pt-1 pb-0.5 font-mono text-[10px] text-muted-foreground/70">build {version}</p>
			</DropdownMenu.Content>
		</DropdownMenu.Root>
	</Sidebar.MenuItem>
</Sidebar.Menu>
