<script lang="ts">
	import LogOut from "@lucide/svelte/icons/log-out";
	import { useQueryClient } from "@tanstack/svelte-query";
	import { page } from "$app/state";
	import * as Sidebar from "#lib/components/ui/sidebar/index.js";
	import StatusBadge from "#lib/components/status-badge.svelte";
	import UserAvatar from "#lib/components/user-avatar.svelte";
	import { BRAND, pageOf, pagesFor } from "#lib/nav.ts";
	import { logout, session } from "#lib/session.ts";

	const client = useQueryClient();
	const current = $derived(pageOf(page.url.pathname));
</script>

<Sidebar.Root collapsible="icon">
	<Sidebar.Header>
		<Sidebar.Menu>
			<Sidebar.MenuItem>
				<Sidebar.MenuButton size="lg">
					{#snippet child({ props })}
						<a href="/" {...props}>
							<BRAND class="size-5" />
							<span class="font-semibold">Herald</span>
						</a>
					{/snippet}
				</Sidebar.MenuButton>
			</Sidebar.MenuItem>
		</Sidebar.Menu>
	</Sidebar.Header>
	<Sidebar.Content>
		<Sidebar.Group>
			<Sidebar.GroupContent>
				<Sidebar.Menu>
					{#each pagesFor(session.isMonarch) as item (item.href)}
						<Sidebar.MenuItem>
							<Sidebar.MenuButton isActive={current === item} tooltipContent={item.title}>
								{#snippet child({ props })}
									<a href={item.href} {...props}>
										<item.icon />
										<span>{item.title}</span>
									</a>
								{/snippet}
							</Sidebar.MenuButton>
						</Sidebar.MenuItem>
					{/each}
				</Sidebar.Menu>
			</Sidebar.GroupContent>
		</Sidebar.Group>
	</Sidebar.Content>
	<Sidebar.Footer>
		<Sidebar.Menu>
			{#if session.user}
				{@const user = session.user}
				<Sidebar.MenuItem>
					<!-- who's signed in: a label, not a button -->
					<Sidebar.MenuButton size="lg" class="cursor-default hover:bg-transparent">
						{#snippet child({ props })}
							<div {...props}>
								<UserAvatar {user} />
								<div class="grid min-w-0 flex-1 justify-items-start gap-0.5 leading-tight">
									<span class="max-w-full truncate font-medium">{user.name}</span>
									<StatusBadge kind="role" status={user.role} />
								</div>
							</div>
						{/snippet}
					</Sidebar.MenuButton>
				</Sidebar.MenuItem>
			{/if}
			<Sidebar.MenuItem>
				<Sidebar.MenuButton onclick={() => logout(client)} tooltipContent="Log out">
					<LogOut />
					<span>Log out</span>
				</Sidebar.MenuButton>
			</Sidebar.MenuItem>
		</Sidebar.Menu>
	</Sidebar.Footer>
	<Sidebar.Rail />
</Sidebar.Root>
