<script lang="ts">
	import { page } from "$app/state";
	import BrandMark from "#lib/components/brand-mark.svelte";
	import UserMenu from "#lib/components/user-menu.svelte";
	import * as Sidebar from "#lib/components/ui/sidebar/index.js";
	import { groupsFor, pageOf } from "#lib/nav.ts";
	import { session } from "#lib/session.ts";

	const current = $derived(pageOf(page.url.pathname));
	const sidebar = Sidebar.useSidebar();
</script>

<Sidebar.Root collapsible="icon">
	<Sidebar.Header>
		<Sidebar.Menu>
			<Sidebar.MenuItem>
				<Sidebar.MenuButton size="lg" class="group-data-[collapsible=icon]:p-0!">
					{#snippet child({ props })}
						<a href="/" {...props} onclick={() => sidebar.setOpenMobile(false)}>
							<BrandMark />
							<span class="grid leading-tight">
								<span class="font-semibold tracking-tight">Herald</span>
								<span class="text-xs text-muted-foreground">Admin panel</span>
							</span>
						</a>
					{/snippet}
				</Sidebar.MenuButton>
			</Sidebar.MenuItem>
		</Sidebar.Menu>
	</Sidebar.Header>
	<Sidebar.Content>
		{#each groupsFor(session.isMonarch) as { group, pages } (group)}
			<Sidebar.Group>
				<Sidebar.GroupLabel>{group}</Sidebar.GroupLabel>
				<Sidebar.GroupContent>
					<Sidebar.Menu>
						{#each pages as item (item.href)}
							<Sidebar.MenuItem>
								<Sidebar.MenuButton
									isActive={current === item}
									tooltipContent={item.title}
									class="relative data-active:before:absolute data-active:before:inset-y-1.5 data-active:before:left-0 data-active:before:w-0.5 data-active:before:rounded-full data-active:before:bg-sidebar-primary data-active:[&_svg]:text-sidebar-primary"
								>
									{#snippet child({ props })}
										<a href={item.href} {...props} onclick={() => sidebar.setOpenMobile(false)}>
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
		{/each}
	</Sidebar.Content>
	<Sidebar.Footer>
		<UserMenu />
	</Sidebar.Footer>
	<Sidebar.Rail />
</Sidebar.Root>
