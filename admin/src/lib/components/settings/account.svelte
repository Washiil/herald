<script lang="ts">
	import LogOut from "@lucide/svelte/icons/log-out";
	import { useQueryClient } from "@tanstack/svelte-query";
	import StatusBadge from "#lib/components/status-badge.svelte";
	import { Button } from "#lib/components/ui/button/index.js";
	import UserAvatar from "#lib/components/user-avatar.svelte";
	import { COURTIER_PANEL } from "#lib/people.ts";
	import { logout, session } from "#lib/session.ts";
	import SettingsGroup from "./settings-group.svelte";
	import SettingsRow from "./settings-row.svelte";

	/** Who's signed in (whoever's panel they're viewing), what that lets them do, and signing out. */
	const client = useQueryClient();
	const user = $derived(session.viewer);
</script>

<SettingsGroup title="Signed in">
	<div class="flex items-center gap-3 px-4 py-3.5">
		<UserAvatar user={user ?? { name: "?", avatar: null }} class="size-9" />
		<div class="grid min-w-0 flex-1 gap-0.5">
			<span class="flex min-w-0 items-center gap-2">
				<span class="truncate font-medium">{user?.name ?? "Unknown"}</span>
				{#if user}<StatusBadge kind="role" status={user.role} />{/if}
			</span>
			<span class="truncate text-xs text-muted-foreground">
				{#if session.viewingAs}
					You're viewing the panel as {session.user?.name}, read only.
				{:else if session.isMonarch}
					The whole panel is yours to change.
				{:else}
					{COURTIER_PANEL}
				{/if}
			</span>
		</div>
	</div>
	<SettingsRow label="Sign out" description="Ends this browser's session; sign in again with Discord or the token.">
		<Button variant="outline" onclick={() => logout(client)}><LogOut /> Sign out</Button>
	</SettingsRow>
</SettingsGroup>
